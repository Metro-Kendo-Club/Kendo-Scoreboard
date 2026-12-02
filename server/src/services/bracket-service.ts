import {
  addEntriesSchema,
  bracketSize,
  generateBracket,
  generateBracketSchema,
  roundLabel,
  seedsSchema,
  type BracketDto,
  type EntryDto,
} from '@kendo/shared';
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import type { Db, Executor } from '../db/client.js';
import { brackets, divisionEntries, divisions, matches, players } from '../db/schema.js';
import { conflict, HttpError, notFound, parse } from '../http/errors.js';
import { hasStarted } from './advance.js';
import { selectMatches } from './court-queries.js';
import { normalizeQueue } from './queue.js';

export interface BracketServiceOptions {
  onChanged: (courtIds?: number[]) => void;
  random?: () => number;
  now?: () => number;
}

/** Division entrants, seeding and single-elimination brackets. */
export class BracketService {
  constructor(
    private readonly db: Db,
    private readonly opts: BracketServiceOptions,
  ) {}

  // ---- entrants -----------------------------------------------------------------

  listEntries(divisionId: number): EntryDto[] {
    this.requireDivision(divisionId);
    const rows = this.db
      .select({
        id: divisionEntries.id,
        playerId: divisionEntries.playerId,
        seed: divisionEntries.seed,
        name: players.name,
        dojo: players.dojo,
      })
      .from(divisionEntries)
      .innerJoin(players, eq(players.id, divisionEntries.playerId))
      .where(eq(divisionEntries.divisionId, divisionId))
      .orderBy(asc(players.name))
      .all();
    const used = this.entryMatchCounts(divisionId);
    return rows.map((r) => ({ ...r, matchCount: used.get(r.id) ?? 0 }));
  }

  addEntries(divisionId: number, raw: unknown): EntryDto[] {
    const input = parse(addEntriesSchema, raw);
    const division = this.requireIndividualDivision(divisionId);
    const found = this.db
      .select({ id: players.id })
      .from(players)
      .where(
        and(inArray(players.id, input.playerIds), eq(players.tournamentId, division.tournamentId)),
      )
      .all();
    if (found.length !== new Set(input.playerIds).size) {
      throw new HttpError(400, 'VALIDATION', 'Some players were not found in this tournament');
    }
    const existing = new Set(
      this.db
        .select({ playerId: divisionEntries.playerId })
        .from(divisionEntries)
        .where(eq(divisionEntries.divisionId, divisionId))
        .all()
        .map((e) => e.playerId),
    );
    this.db.transaction((tx) => {
      for (const playerId of new Set(input.playerIds)) {
        if (!existing.has(playerId))
          tx.insert(divisionEntries).values({ divisionId, playerId }).run();
      }
    });
    this.opts.onChanged([]);
    return this.listEntries(divisionId);
  }

  removeEntry(divisionId: number, entryId: number): void {
    const entry = this.db
      .select()
      .from(divisionEntries)
      .where(and(eq(divisionEntries.id, entryId), eq(divisionEntries.divisionId, divisionId)))
      .get();
    if (!entry) throw notFound('Entry');
    if ((this.entryMatchCounts(divisionId).get(entryId) ?? 0) > 0) {
      throw conflict(
        'ENTRY_IN_MATCHES',
        'This player is in a match in this division. Delete the bracket (or that match) first.',
      );
    }
    this.db.delete(divisionEntries).where(eq(divisionEntries.id, entryId)).run();
    this.opts.onChanged([]);
  }

  /** Set manual seeds. Seeds must be unique; null clears a seed. */
  setSeeds(divisionId: number, raw: unknown): EntryDto[] {
    const input = parse(seedsSchema, raw);
    this.requireDivision(divisionId);
    const ids = new Set(
      this.db
        .select({ id: divisionEntries.id })
        .from(divisionEntries)
        .where(eq(divisionEntries.divisionId, divisionId))
        .all()
        .map((e) => e.id),
    );
    const seeds = input.seeds.map((s) => s.seed).filter((s): s is number => s !== null);
    if (new Set(seeds).size !== seeds.length) {
      throw new HttpError(400, 'VALIDATION', 'Each seed number can only be used once');
    }
    if (input.seeds.some((s) => !ids.has(s.entryId))) {
      throw new HttpError(400, 'VALIDATION', 'Some entries are not in this division');
    }
    // Draw positions can go up to the bracket size (e.g. 8 with 7 players, for a bye).
    const max = bracketSize(Math.max(ids.size, 2));
    if (seeds.some((s) => s > max)) {
      throw new HttpError(400, 'VALIDATION', `Numbers must be between 1 and ${max}`);
    }
    this.db.transaction((tx) => {
      for (const s of input.seeds) {
        tx.update(divisionEntries)
          .set({ seed: s.seed })
          .where(eq(divisionEntries.id, s.entryId))
          .run();
      }
    });
    this.opts.onChanged([]);
    return this.listEntries(divisionId);
  }

  // ---- brackets -----------------------------------------------------------------

  getBracket(divisionId: number): BracketDto | null {
    this.requireDivision(divisionId);
    const b = this.db.select().from(brackets).where(eq(brackets.divisionId, divisionId)).get();
    if (!b) return null;
    const all = selectMatches(this.db, eq(matches.bracketId, b.id));
    const totalRounds = Math.log2(b.size);
    const rounds = Array.from({ length: totalRounds }, (_, i) => ({
      round: i + 1,
      label: roundLabel(i + 1, totalRounds),
      matches: all.filter((m) => m.round === i + 1).sort((x, y) => (x.slot ?? 0) - (y.slot ?? 0)),
    }));

    // Entrants changed if the first round no longer holds exactly the current entries.
    const inBracket = new Set(
      rounds[0]?.matches
        .flatMap((m) => [m.red?.entryId, m.white?.entryId])
        .filter((x) => x !== undefined),
    );
    const current = this.db
      .select({ id: divisionEntries.id })
      .from(divisionEntries)
      .where(eq(divisionEntries.divisionId, divisionId))
      .all();
    const entriesChanged =
      current.length !== inBracket.size || current.some((e) => !inBracket.has(e.id));

    return {
      size: b.size,
      seedingMode: b.seedingMode,
      generatedAt: b.generatedAt,
      rounds,
      entriesChanged,
      started: all.some((m) => m.started),
    };
  }

  /**
   * Generate (or regenerate) the division's bracket from its current entrants. Refused
   * once any bracket match has been played. Matches are created without a court; the
   * admin assigns them to court queues.
   */
  generate(divisionId: number, raw: unknown): BracketDto {
    const input = parse(generateBracketSchema, raw);
    const division = this.requireIndividualDivision(divisionId);
    const entries = this.db
      .select({ entryId: divisionEntries.id, seed: divisionEntries.seed })
      .from(divisionEntries)
      .where(eq(divisionEntries.divisionId, divisionId))
      .all();
    if (entries.length < 2) {
      throw new HttpError(400, 'VALIDATION', 'Enter at least two players in this division first');
    }
    let plan;
    try {
      plan = generateBracket(entries, input.mode, this.opts.random);
    } catch (e) {
      throw new HttpError(
        400,
        'VALIDATION',
        e instanceof Error ? e.message : 'Cannot build bracket',
      );
    }

    const touchedCourts = new Set<number>();
    this.db.transaction((tx) => {
      for (const c of removeBracket(tx, divisionId)) touchedCourts.add(c);

      const now = (this.opts.now ?? Date.now)();
      const b = tx
        .insert(brackets)
        .values({ divisionId, size: plan.size, seedingMode: input.mode, generatedAt: now })
        .returning()
        .get();

      const last = tx
        .select({ n: max(matches.matchNumber) })
        .from(matches)
        .where(eq(matches.tournamentId, division.tournamentId))
        .get();
      let nextNumber = (last?.n ?? 0) + 1;
      const numbers = new Map<string, number>();
      for (const m of plan.matches) if (!m.isBye) numbers.set(`${m.round}:${m.slot}`, nextNumber++);

      // Insert from the final backwards so each match can point at the one it feeds.
      const ids = new Map<string, number>();
      for (const m of [...plan.matches].reverse()) {
        const nextKey = `${m.round + 1}:${Math.floor(m.slot / 2)}`;
        const row = tx
          .insert(matches)
          .values({
            tournamentId: division.tournamentId,
            divisionId,
            bracketId: b.id,
            round: m.round,
            slot: m.slot,
            redEntryId: m.red,
            whiteEntryId: m.white,
            nextMatchId: ids.get(nextKey) ?? null,
            nextSide: m.round < plan.rounds ? (m.slot % 2 === 0 ? 'red' : 'white') : null,
            matchNumber: numbers.get(`${m.round}:${m.slot}`) ?? null,
            ...(m.isBye
              ? {
                  status: 'completed' as const,
                  resultType: 'bye' as const,
                  winnerSide: m.red !== null ? ('red' as const) : ('white' as const),
                  completedAt: now,
                }
              : {}),
          })
          .returning()
          .get();
        ids.set(`${m.round}:${m.slot}`, row.id);
      }

      tx.update(divisions)
        .set({ status: 'bracket_generated' })
        .where(eq(divisions.id, divisionId))
        .run();
      for (const c of touchedCourts) normalizeQueue(tx, c);
    });

    this.opts.onChanged([...touchedCourts]);
    const dto = this.getBracket(divisionId);
    if (!dto) throw new Error('bracket vanished');
    return dto;
  }

  /** Delete an unplayed bracket, e.g. to change entrants or go back to manual matches. */
  deleteBracket(divisionId: number): void {
    this.requireDivision(divisionId);
    let touched: number[] = [];
    this.db.transaction((tx) => {
      touched = removeBracket(tx, divisionId);
      for (const c of touched) normalizeQueue(tx, c);
      tx.update(divisions).set({ status: 'setup' }).where(eq(divisions.id, divisionId)).run();
    });
    this.opts.onChanged(touched);
  }

  // ---- helpers ------------------------------------------------------------------

  /** Player entries and brackets are for individual divisions; teams are entered by roster. */
  private requireIndividualDivision(id: number) {
    const d = this.requireDivision(id);
    if (d.format !== 'individual') {
      throw new HttpError(
        400,
        'VALIDATION',
        `${d.name} is a team division. Paste its team roster instead.`,
      );
    }
    return d;
  }

  private requireDivision(id: number) {
    const d = this.db.select().from(divisions).where(eq(divisions.id, id)).get();
    if (!d) throw notFound('Division');
    return d;
  }

  private entryMatchCounts(divisionId: number): Map<number, number> {
    const counts = new Map<number, number>();
    const rows = this.db
      .select({ red: matches.redEntryId, white: matches.whiteEntryId })
      .from(matches)
      .where(eq(matches.divisionId, divisionId))
      .all();
    for (const r of rows) {
      for (const id of [r.red, r.white]) if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }
}

/**
 * Remove a division's bracket and its matches if none has been played. Returns the
 * courts whose queues held bracket matches. Throws if the bracket has started.
 */
function removeBracket(tx: Executor, divisionId: number): number[] {
  const old = tx.select().from(brackets).where(eq(brackets.divisionId, divisionId)).get();
  if (!old) return [];
  const oldMatches = tx.select().from(matches).where(eq(matches.bracketId, old.id)).all();
  if (oldMatches.some((m) => m.resultType !== 'bye' && hasStarted(m))) {
    throw conflict(
      'BRACKET_STARTED',
      'Matches in this bracket have been played, so it can no longer be changed.',
    );
  }
  const courtIds = new Set<number>();
  for (const m of oldMatches) if (m.courtId !== null) courtIds.add(m.courtId);
  // Admin edits may have logged events on unplayed matches; they go with the match.
  tx.delete(matches).where(eq(matches.bracketId, old.id)).run();
  tx.delete(brackets).where(eq(brackets.id, old.id)).run();
  return [...courtIds];
}
