import {
  DEFAULT_RULES,
  MAX_IMPORT_ROWS,
  importCsvSchema,
  planPlayerImport,
  playerKey,
  readPlayerCsv,
  type ImportPreview,
  type ImportResultDto,
} from '@kendo/shared';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { divisionEntries, divisions, players } from '../db/schema.js';
import { HttpError, parse } from '../http/errors.js';
import { currentTournamentId } from './court-queries.js';

/** CSV player registration: preview first, then commit. */
export class ImportService {
  constructor(
    private readonly db: Db,
    private readonly onChanged: () => void,
  ) {}

  preview(raw: unknown): ImportPreview {
    const { csv } = parse(importCsvSchema, raw);
    return this.plan(this.tournamentId(), csv);
  }

  /**
   * Import the file. The plan is recomputed here rather than trusting the preview, so
   * players registered in the meantime are matched, not duplicated.
   */
  commit(raw: unknown): ImportResultDto {
    const { csv } = parse(importCsvSchema, raw);
    const tournamentId = this.tournamentId();
    const plan = this.plan(tournamentId, csv);
    const result: ImportResultDto = {
      created: 0,
      enrolled: 0,
      skipped: 0,
      divisionsCreated: 0,
      ranksUpdated: 0,
    };

    this.db.transaction((tx) => {
      const divisionIds = new Map<string, number>();
      for (const name of plan.newDivisions) {
        const d = tx
          .insert(divisions)
          .values({ tournamentId, name, rulesJson: JSON.stringify(DEFAULT_RULES) })
          .returning()
          .get();
        divisionIds.set(name.toLowerCase(), d.id);
        result.divisionsCreated++;
      }
      const teamDivisions = new Set(
        tx
          .select({ id: divisions.id })
          .from(divisions)
          .where(and(eq(divisions.tournamentId, tournamentId), eq(divisions.format, 'team')))
          .all()
          .map((d) => d.id),
      );
      // Rows repeated within the file still enrol their first occurrence's player.
      const playerByKey = new Map<string, number>();

      for (const row of plan.rows) {
        if (row.status === 'invalid') {
          result.skipped++;
          continue;
        }
        const key = playerKey(row.name, row.dojo);
        let playerId: number | null = row.existingPlayerId ?? playerByKey.get(key) ?? null;
        if (row.status === 'new') {
          playerId = tx
            .insert(players)
            .values({
              tournamentId,
              name: row.name,
              dojo: row.dojo,
              rank: row.rank,
              normalizedKey: key,
            })
            .returning()
            .get().id;
          result.created++;
        } else if (row.updatesRank && playerId !== null) {
          tx.update(players).set({ rank: row.rank }).where(eq(players.id, playerId)).run();
          result.ranksUpdated++;
        } else {
          result.skipped++;
        }
        if (playerId === null) continue;
        playerByKey.set(key, playerId);

        const divisionId =
          row.divisionId ??
          (row.division ? divisionIds.get(row.division.toLowerCase()) : undefined);
        if (divisionId === undefined || divisionId === null) continue;
        if (teamDivisions.has(divisionId)) continue; // teams come from the roster paste
        const already = tx
          .select({ id: divisionEntries.id })
          .from(divisionEntries)
          .where(
            and(eq(divisionEntries.divisionId, divisionId), eq(divisionEntries.playerId, playerId)),
          )
          .get();
        if (!already) {
          tx.insert(divisionEntries).values({ divisionId, playerId }).run();
          result.enrolled++;
        }
      }
    });

    this.onChanged();
    return result;
  }

  private plan(tournamentId: number, csv: string): ImportPreview {
    const rows = readPlayerCsv(csv);
    if (rows.length === 0) throw new HttpError(400, 'VALIDATION', 'The file has no player rows');
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new HttpError(
        400,
        'VALIDATION',
        `At most ${MAX_IMPORT_ROWS} rows can be imported at once`,
      );
    }
    const existingPlayers = this.db
      .select({ id: players.id, name: players.name, dojo: players.dojo, rank: players.rank })
      .from(players)
      .where(eq(players.tournamentId, tournamentId))
      .all();
    const existingDivisions = this.db
      .select({ id: divisions.id, name: divisions.name })
      .from(divisions)
      .where(eq(divisions.tournamentId, tournamentId))
      .all();
    return planPlayerImport(rows, existingPlayers, existingDivisions);
  }

  private tournamentId(): number {
    const id = currentTournamentId(this.db);
    if (id === null) throw new HttpError(409, 'NO_TOURNAMENT', 'Create a tournament first');
    return id;
  }
}
