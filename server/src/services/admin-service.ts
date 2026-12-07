import {
  courtLetter,
  courtShimpanPoolSchema,
  parseShimpanIds,
  parseShimpanPool,
  shimpanIdList,
  describeOutcome,
  matchOutcome,
  matchProgress,
  playerKey,
  rulesConfigSchema,
  type AdminMatchDto,
  type CourtBoardDto,
  type DivisionDto,
  type PlayerDto,
  type TournamentDto,
  type TournamentSummaryDto,
  assignCourtSchema,
  createMatchSchema,
  createPoolSchema,
  roundRobinPairs,
  createPlayerSchema,
  createTournamentSchema,
  divisionInputSchema,
  queueOrderSchema,
  updateTournamentSchema,
} from '@kendo/shared';
import { and, asc, count, desc, eq, inArray, isNull, max, ne, or, type SQL } from 'drizzle-orm';
import type { Db, Executor } from '../db/client.js';
import {
  brackets,
  courts,
  divisionEntries,
  divisions,
  matches,
  players,
  teamMembers,
  teams,
  tournaments,
} from '../db/schema.js';
import { conflict, HttpError, notFound, parse } from '../http/errors.js';
import {
  courtQueue,
  currentTournamentId,
  matchState,
  matchSummary,
  selectMatches,
} from './court-queries.js';
import { advanceWinner } from './advance.js';
import { normalizeQueue } from './queue.js';

export interface AdminServiceOptions {
  /** Called after a change; `courtIds` are courts whose screens must refresh (all if omitted). */
  onChanged: (courtIds?: number[]) => void;
  /** Called when courts are created or removed. */
  onCourtsChanged: () => void;
  pinRequired: boolean;
}

/**
 * Tournament setup: courts, players, divisions, matches and court queues. Scoring is
 * not touched here; that is MatchService's job.
 */
export class AdminService {
  constructor(
    private readonly db: Db,
    private readonly opts: AdminServiceOptions,
  ) {}

  // ---- tournament & courts ------------------------------------------------

  /** The current tournament, or a specific (e.g. past) one by id. */
  tournament(tournamentId?: number): TournamentDto | null {
    const currentId = currentTournamentId(this.db);
    const id = tournamentId ?? currentId;
    if (id === null) return null;
    const t = this.db.select().from(tournaments).where(eq(tournaments.id, id)).get();
    if (!t) return null;
    const courtRows = this.db
      .select({ id: courts.id, number: courts.number, name: courts.name })
      .from(courts)
      .where(eq(courts.tournamentId, id))
      .orderBy(asc(courts.number))
      .all();
    const cho =
      t.shimpanChoId === null
        ? null
        : (this.db
            .select({
              playerId: players.id,
              name: players.name,
              dojo: players.dojo,
              rank: players.rank,
            })
            .from(players)
            .where(eq(players.id, t.shimpanChoId))
            .get() ?? null);
    return {
      id: t.id,
      name: t.name,
      createdAt: t.createdAt,
      current: t.id === currentId,
      courts: courtRows,
      pinRequired: this.opts.pinRequired,
      shimpanCho: cho,
    };
  }

  /** Every tournament, newest first, with headline counts for the archive. */
  listTournaments(): TournamentSummaryDto[] {
    const currentId = currentTournamentId(this.db);
    const countBy = (rows: { k: number | null; n: number }[]) =>
      new Map(rows.map((r) => [r.k, r.n] as const));
    const realMatch = or(isNull(matches.resultType), ne(matches.resultType, 'bye'));
    const courtsBy = countBy(
      this.db
        .select({ k: courts.tournamentId, n: count() })
        .from(courts)
        .groupBy(courts.tournamentId)
        .all(),
    );
    const playersBy = countBy(
      this.db
        .select({ k: players.tournamentId, n: count() })
        .from(players)
        .groupBy(players.tournamentId)
        .all(),
    );
    const divisionsBy = countBy(
      this.db
        .select({ k: divisions.tournamentId, n: count() })
        .from(divisions)
        .groupBy(divisions.tournamentId)
        .all(),
    );
    const matchesBy = countBy(
      this.db
        .select({ k: matches.tournamentId, n: count() })
        .from(matches)
        .where(realMatch)
        .groupBy(matches.tournamentId)
        .all(),
    );
    const doneBy = countBy(
      this.db
        .select({ k: matches.tournamentId, n: count() })
        .from(matches)
        .where(and(realMatch, eq(matches.status, 'completed')))
        .groupBy(matches.tournamentId)
        .all(),
    );
    return this.db
      .select()
      .from(tournaments)
      .orderBy(desc(tournaments.id))
      .all()
      .map((t) => ({
        id: t.id,
        name: t.name,
        createdAt: t.createdAt,
        current: t.id === currentId,
        courtCount: courtsBy.get(t.id) ?? 0,
        playerCount: playersBy.get(t.id) ?? 0,
        divisionCount: divisionsBy.get(t.id) ?? 0,
        matchCount: matchesBy.get(t.id) ?? 0,
        completedCount: doneBy.get(t.id) ?? 0,
      }));
  }

  /** Start a new tournament. The previous one stays in the database for history. */
  createTournament(raw: unknown): TournamentDto {
    const input = parse(createTournamentSchema, raw);
    this.assertNothingInProgress();
    this.db.transaction((tx) => {
      const t = tx
        .insert(tournaments)
        .values({
          name: input.name,
          courtCount: input.courtCount,
          activatedAt: nextActivation(tx),
        })
        .returning()
        .get();
      for (let n = 1; n <= input.courtCount; n++) {
        tx.insert(courts).values({ tournamentId: t.id, number: n }).run();
      }
    });
    this.opts.onCourtsChanged();
    this.opts.onChanged();
    return this.requireTournament();
  }

  /**
   * Make a past tournament the current one again, e.g. to finish an event that ran over
   * two days. Its courts, queues and unfinished matches come back exactly as they were.
   */
  reopenTournament(tournamentId: number): TournamentDto {
    const target = this.requireTournament(tournamentId);
    if (target.current) return target;
    this.assertNothingInProgress();
    this.db.transaction((tx) => {
      tx.update(tournaments)
        .set({ activatedAt: nextActivation(tx) })
        .where(eq(tournaments.id, tournamentId))
        .run();
    });
    this.opts.onCourtsChanged();
    this.opts.onChanged();
    return this.requireTournament();
  }

  /** Permanently delete a past tournament and everything in it. Never the current one. */
  deleteTournament(tournamentId: number): void {
    const t = this.requireTournament(tournamentId);
    if (t.current) {
      throw conflict(
        'TOURNAMENT_CURRENT',
        'This is the current tournament. Start or reopen another one before deleting it.',
      );
    }
    this.db.transaction((tx) => {
      const divisionIds = tx
        .select({ id: divisions.id })
        .from(divisions)
        .where(eq(divisions.tournamentId, tournamentId))
        .all()
        .map((d) => d.id);
      // Children before parents, so no foreign key is ever left dangling. Match events go
      // with their matches (ON DELETE CASCADE).
      tx.update(courts)
        .set({ currentMatchId: null })
        .where(eq(courts.tournamentId, tournamentId))
        .run();
      tx.delete(matches).where(eq(matches.tournamentId, tournamentId)).run();
      if (divisionIds.length > 0) {
        tx.delete(brackets).where(inArray(brackets.divisionId, divisionIds)).run();
        tx.delete(divisionEntries).where(inArray(divisionEntries.divisionId, divisionIds)).run();
      }
      tx.delete(divisions).where(eq(divisions.tournamentId, tournamentId)).run();
      tx.delete(players).where(eq(players.tournamentId, tournamentId)).run();
      tx.delete(courts).where(eq(courts.tournamentId, tournamentId)).run();
      tx.delete(tournaments).where(eq(tournaments.id, tournamentId)).run();
    });
    this.opts.onChanged([]);
  }

  /** Switching tournaments mid-match would strand a court; refuse while any is playing. */
  private assertNothingInProgress(): void {
    const currentId = currentTournamentId(this.db);
    if (currentId === null) return;
    const playing = this.db
      .select({ number: courts.number })
      .from(matches)
      .innerJoin(courts, eq(courts.id, matches.courtId))
      .where(and(eq(matches.tournamentId, currentId), eq(matches.status, 'in_progress')))
      .all();
    if (playing.length > 0) {
      const list = playing
        .map((c) => c.number)
        .sort((a, b) => a - b)
        .join(', ');
      throw conflict(
        'MATCHES_IN_PROGRESS',
        `Court${playing.length > 1 ? 's' : ''} ${list} still ${playing.length > 1 ? 'have matches' : 'has a match'} in progress. Finish ${playing.length > 1 ? 'them' : 'it'} first.`,
      );
    }
  }

  updateTournament(raw: unknown): TournamentDto {
    const input = parse(updateTournamentSchema, raw);
    const t = this.requireTournament();
    this.db.transaction((tx) => {
      if (input.name !== undefined) {
        tx.update(tournaments).set({ name: input.name }).where(eq(tournaments.id, t.id)).run();
      }
      if (input.shimpanChoId !== undefined) {
        if (input.shimpanChoId !== null) this.requirePlayerIn(t.id, input.shimpanChoId);
        tx.update(tournaments)
          .set({ shimpanChoId: input.shimpanChoId })
          .where(eq(tournaments.id, t.id))
          .run();
      }
      const courtCount = input.courtCount;
      if (courtCount !== undefined) {
        const current = t.courts.length;
        for (let n = current + 1; n <= courtCount; n++) {
          tx.insert(courts).values({ tournamentId: t.id, number: n }).run();
        }
        const removed = t.courts.filter((c) => c.number > courtCount);
        for (const c of removed) {
          const used = tx
            .select({ n: count() })
            .from(matches)
            .where(eq(matches.courtId, c.id))
            .get();
          if ((used?.n ?? 0) > 0) {
            throw conflict(
              'COURT_IN_USE',
              `Court ${c.number} has matches. Move them to another court first.`,
            );
          }
          tx.delete(courts).where(eq(courts.id, c.id)).run();
        }
        tx.update(tournaments).set({ courtCount }).where(eq(tournaments.id, t.id)).run();
      }
    });
    if (input.courtCount !== undefined) this.opts.onCourtsChanged();
    this.opts.onChanged();
    return this.requireTournament();
  }

  courtBoard(): CourtBoardDto[] {
    const t = this.requireTournament();
    const rows = new Map(
      this.db
        .select({
          id: courts.id,
          currentMatchId: courts.currentMatchId,
          shimpanPoolJson: courts.shimpanPoolJson,
        })
        .from(courts)
        .where(eq(courts.tournamentId, t.id))
        .all()
        .map((c) => [c.id, c] as const),
    );
    const people = new Map(
      this.db
        .select({
          playerId: players.id,
          name: players.name,
          dojo: players.dojo,
          rank: players.rank,
        })
        .from(players)
        .where(eq(players.tournamentId, t.id))
        .all()
        .map((p) => [p.playerId, p] as const),
    );
    return t.courts.map((court) => {
      const currentId = rows.get(court.id)?.currentMatchId ?? null;
      const shimpanPool = parseShimpanPool(rows.get(court.id)?.shimpanPoolJson ?? null).flatMap(
        (id) => people.get(id) ?? [],
      );
      const summary = currentId !== null ? matchSummary(this.db, currentId) : null;
      let current: CourtBoardDto['current'] = null;
      if (summary) {
        const state = matchState(this.db, summary.id);
        const outcome = matchOutcome(state);
        current = {
          match: summary,
          progress: matchProgress(state),
          outcomeText: outcome
            ? describeOutcome(outcome, outcome.winner ? summary[outcome.winner] : null)
            : null,
        };
      }
      return { court, shimpanPool, current, queue: courtQueue(this.db, court.id) };
    });
  }

  /** The court's shimpan pool, offered first when picking shimpan for its matches. */
  setCourtShimpanPool(courtId: number, raw: unknown): void {
    const { playerIds } = parse(courtShimpanPoolSchema, raw);
    const court = this.db.select().from(courts).where(eq(courts.id, courtId)).get();
    if (!court) throw notFound('Court');
    for (const id of playerIds) this.requirePlayerIn(court.tournamentId, id);
    this.db
      .update(courts)
      .set({ shimpanPoolJson: playerIds.length > 0 ? JSON.stringify(playerIds) : null })
      .where(eq(courts.id, courtId))
      .run();
    this.opts.onChanged([]);
  }

  private requirePlayerIn(tournamentId: number, playerId: number): void {
    const p = this.db.select().from(players).where(eq(players.id, playerId)).get();
    if (!p || p.tournamentId !== tournamentId) throw notFound('Player');
  }

  /** Where a player is noted as a shimpan (a match or a court's pool), if anywhere. */
  private shimpanUse(tournamentId: number, playerId: number): string | null {
    const has = (json: string | null) => {
      const ids = parseShimpanIds(json);
      return ids !== null && shimpanIdList(ids).includes(playerId);
    };
    const match = this.db
      .select({
        id: matches.id,
        matchNumber: matches.matchNumber,
        shimpanJson: matches.shimpanJson,
      })
      .from(matches)
      .where(eq(matches.tournamentId, tournamentId))
      .all()
      .find((m) => has(m.shimpanJson));
    if (match) return `a shimpan on match ${match.matchNumber ?? match.id}`;
    const court = this.shimpanCourts(tournamentId).get(playerId)?.[0];
    return court !== undefined ? `a shimpan in court ${courtLetter(court)}'s pool` : null;
  }

  /** Each player's courts (by number) whose shimpan pool they are in. */
  private shimpanCourts(tournamentId: number): Map<number, number[]> {
    const byPlayer = new Map<number, number[]>();
    const rows = this.db
      .select({ number: courts.number, shimpanPoolJson: courts.shimpanPoolJson })
      .from(courts)
      .where(eq(courts.tournamentId, tournamentId))
      .orderBy(asc(courts.number))
      .all();
    for (const c of rows) {
      for (const id of parseShimpanPool(c.shimpanPoolJson)) {
        byPlayer.set(id, [...(byPlayer.get(id) ?? []), c.number]);
      }
    }
    return byPlayer;
  }

  // ---- players --------------------------------------------------------------

  listPlayers(tournamentId?: number): PlayerDto[] {
    const t = this.requireTournament(tournamentId);
    const rows = this.db
      .select()
      .from(players)
      .where(eq(players.tournamentId, t.id))
      .orderBy(asc(players.name))
      .all();
    const counts = this.matchCountsByPlayer(t.id);
    const pools = this.shimpanCourts(t.id);
    return rows.map((p) => this.toPlayerDto(p, counts.get(p.id) ?? 0, pools.get(p.id)));
  }

  createPlayer(raw: unknown): PlayerDto {
    const input = parse(createPlayerSchema, raw);
    const t = this.requireTournament();
    const key = playerKey(input.name, input.dojo);
    if (!input.allowDuplicate) this.assertNotDuplicate(t.id, key, null);
    const p = this.db
      .insert(players)
      .values({
        tournamentId: t.id,
        name: input.name,
        dojo: input.dojo,
        rank: input.rank,
        notes: input.notes,
        isShimpan: input.isShimpan ?? false,
        normalizedKey: key,
      })
      .returning()
      .get();
    this.opts.onChanged([]);
    return this.toPlayerDto(p, 0);
  }

  updatePlayer(id: number, raw: unknown): PlayerDto {
    const input = parse(createPlayerSchema, raw);
    const existing = this.requirePlayer(id);
    const key = playerKey(input.name, input.dojo);
    if (!input.allowDuplicate) this.assertNotDuplicate(existing.tournamentId, key, id);
    const p = this.db
      .update(players)
      .set({
        name: input.name,
        dojo: input.dojo,
        rank: input.rank,
        notes: input.notes,
        isShimpan: input.isShimpan ?? existing.isShimpan,
        normalizedKey: key,
      })
      .where(eq(players.id, id))
      .returning()
      .get();
    // Names appear on every screen showing this player's matches.
    this.opts.onChanged();
    return this.toPlayerDto(
      p,
      this.matchCountsByPlayer(existing.tournamentId).get(id) ?? 0,
      this.shimpanCourts(existing.tournamentId).get(id),
    );
  }

  deletePlayer(id: number): void {
    const p = this.requirePlayer(id);
    if ((this.matchCountsByPlayer(p.tournamentId).get(id) ?? 0) > 0) {
      throw conflict('PLAYER_IN_MATCHES', `${p.name} is in a match. Delete the match first.`);
    }
    const team = this.db
      .select({ name: teams.name })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(eq(teamMembers.playerId, id))
      .get();
    if (team) {
      throw conflict('PLAYER_IN_TEAM', `${p.name} is on ${team.name}. Change that team first.`);
    }
    const use = this.shimpanUse(p.tournamentId, id);
    if (use) {
      throw conflict('PLAYER_IS_SHIMPAN', `${p.name} is noted as ${use}. Change that first.`);
    }
    this.db.transaction((tx) => {
      tx.delete(divisionEntries).where(eq(divisionEntries.playerId, id)).run();
      tx.delete(players).where(eq(players.id, id)).run();
    });
    this.opts.onChanged([]);
  }

  // ---- divisions ------------------------------------------------------------

  listDivisions(tournamentId?: number): DivisionDto[] {
    const t = this.requireTournament(tournamentId);
    const rows = this.db
      .select()
      .from(divisions)
      .where(eq(divisions.tournamentId, t.id))
      .orderBy(asc(divisions.name))
      .all();
    const counts = new Map(
      this.db
        .select({ divisionId: matches.divisionId, n: count() })
        .from(matches)
        .where(
          and(
            eq(matches.tournamentId, t.id),
            or(isNull(matches.resultType), ne(matches.resultType, 'bye')),
          ),
        )
        .groupBy(matches.divisionId)
        .all()
        .map((r) => [r.divisionId, r.n]),
    );
    const entryCounts = new Map(
      this.db
        .select({ divisionId: divisionEntries.divisionId, n: count() })
        .from(divisionEntries)
        .groupBy(divisionEntries.divisionId)
        .all()
        .map((r) => [r.divisionId, r.n]),
    );
    const withBracket = new Set(
      this.db
        .select({ divisionId: brackets.divisionId })
        .from(brackets)
        .all()
        .map((b) => b.divisionId),
    );
    const teamCounts = new Map(
      this.db
        .select({ divisionId: teams.divisionId, n: count() })
        .from(teams)
        .groupBy(teams.divisionId)
        .all()
        .map((r) => [r.divisionId, r.n]),
    );
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      format: d.format,
      teamSize: d.teamSize === 3 ? 3 : 5,
      rules: rulesConfigSchema.parse(JSON.parse(d.rulesJson)),
      matchCount: counts.get(d.id) ?? 0,
      entryCount: (entryCounts.get(d.id) ?? 0) + (teamCounts.get(d.id) ?? 0),
      hasBracket: withBracket.has(d.id),
    }));
  }

  createDivision(raw: unknown): DivisionDto {
    const input = parse(divisionInputSchema, raw);
    const t = this.requireTournament();
    const d = this.db
      .insert(divisions)
      .values({
        tournamentId: t.id,
        name: input.name,
        format: input.format,
        teamSize: input.teamSize,
        rulesJson: JSON.stringify(input.rules),
      })
      .returning()
      .get();
    this.opts.onChanged([]);
    return {
      id: d.id,
      name: d.name,
      format: d.format,
      teamSize: input.teamSize,
      rules: input.rules,
      matchCount: 0,
      entryCount: 0,
      hasBracket: false,
    };
  }

  /** Rule changes apply to matches loaded afterwards; loaded matches keep their snapshot. */
  updateDivision(id: number, raw: unknown): DivisionDto {
    const input = parse(divisionInputSchema, raw);
    const existing = this.requireDivision(id);
    if (input.format !== existing.format || input.teamSize !== existing.teamSize) {
      const dto = this.listDivisions().find((d) => d.id === id);
      if (dto && (dto.matchCount > 0 || dto.entryCount > 0)) {
        throw conflict(
          'DIVISION_IN_USE',
          'Remove the entrants, teams and matches before changing the format or team size.',
        );
      }
    }
    this.db
      .update(divisions)
      .set({
        name: input.name,
        format: input.format,
        teamSize: input.teamSize,
        rulesJson: JSON.stringify(input.rules),
      })
      .where(eq(divisions.id, id))
      .run();
    this.opts.onChanged();
    const dto = this.listDivisions().find((d) => d.id === id);
    if (!dto) throw notFound('Division');
    return dto;
  }

  deleteDivision(id: number): void {
    this.requireDivision(id);
    const used = this.db
      .select({ n: count() })
      .from(matches)
      .where(eq(matches.divisionId, id))
      .get();
    if ((used?.n ?? 0) > 0) {
      throw conflict('DIVISION_IN_USE', 'This division has matches. Delete them first.');
    }
    this.db.transaction((tx) => {
      tx.delete(divisionEntries).where(eq(divisionEntries.divisionId, id)).run();
      tx.delete(divisions).where(eq(divisions.id, id)).run();
    });
    this.opts.onChanged([]);
  }

  // ---- matches & queues -------------------------------------------------------

  /** Every real match (byes are only shown in the bracket), in match-number order. */
  listMatches(): AdminMatchDto[] {
    const t = this.requireTournament();
    return selectMatches(this.db, eq(matches.tournamentId, t.id))
      .filter((m) => m.resultType !== 'bye')
      .sort((a, b) => (a.matchNumber ?? 0) - (b.matchNumber ?? 0));
  }

  createMatch(raw: unknown): AdminMatchDto {
    const input = parse(createMatchSchema, raw);
    const t = this.requireTournament();
    const division = this.requireDivision(input.divisionId);
    if (division.tournamentId !== t.id) {
      throw new HttpError(400, 'VALIDATION', 'The division must belong to this tournament');
    }
    if (input.courtId !== null) this.requireCourt(input.courtId, t.id);
    const team = division.format === 'team';
    const extra = {
      label: input.label,
      rulesOverrideJson: input.encho ? JSON.stringify(input.encho) : null,
    };
    // A side may be the winner or loser of an earlier match, filled in when that match ends.
    const feederOf = (winnerOf?: number, loserOf?: number) =>
      winnerOf !== undefined
        ? { match: this.requireFeeder(winnerOf, division.id, false), loser: false }
        : loserOf !== undefined
          ? { match: this.requireFeeder(loserOf, division.id, true), loser: true }
          : null;
    const from = {
      red: feederOf(input.redFromMatchId, input.redLoserOfMatchId),
      white: feederOf(input.whiteFromMatchId, input.whiteLoserOfMatchId),
    };
    const matchId = this.db.transaction((tx) => {
      let sides: Partial<typeof matches.$inferInsert>;
      if (team) {
        const redId = from.red ? null : (input.redTeamId ?? null);
        const whiteId = from.white ? null : (input.whiteTeamId ?? null);
        if ((redId === null && !from.red) || (whiteId === null && !from.white)) {
          throw new HttpError(
            400,
            'VALIDATION',
            `${division.name} is a team division: choose two teams`,
          );
        }
        const red = redId !== null ? this.requireTeam(redId, division.id) : null;
        const white = whiteId !== null ? this.requireTeam(whiteId, division.id) : null;
        // Each team fields its roster order; members may swap after the team's first match.
        const empty = Array.from({ length: division.teamSize }, () => null);
        const lineup = {
          red: red ? this.rosterIds(red.id, division.teamSize) : empty,
          white: white ? this.rosterIds(white.id, division.teamSize) : empty,
        };
        sides = {
          format: 'team',
          redTeamId: red?.id ?? null,
          whiteTeamId: white?.id ?? null,
          lineupJson: JSON.stringify(lineup),
        };
      } else {
        const redId = from.red ? null : (input.redPlayerId ?? null);
        const whiteId = from.white ? null : (input.whitePlayerId ?? null);
        if ((redId === null && !from.red) || (whiteId === null && !from.white)) {
          throw new HttpError(400, 'VALIDATION', 'Choose two players');
        }
        const red = redId !== null ? this.requirePlayer(redId) : null;
        const white = whiteId !== null ? this.requirePlayer(whiteId) : null;
        if ((red && red.tournamentId !== t.id) || (white && white.tournamentId !== t.id)) {
          throw new HttpError(400, 'VALIDATION', 'Players must belong to this tournament');
        }
        sides = {
          redEntryId: red ? ensureEntry(tx, division.id, red.id) : null,
          whiteEntryId: white ? ensureEntry(tx, division.id, white.id) : null,
        };
      }
      const last = tx
        .select({ n: max(matches.matchNumber) })
        .from(matches)
        .where(eq(matches.tournamentId, t.id))
        .get();
      const m = tx
        .insert(matches)
        .values({
          tournamentId: t.id,
          divisionId: division.id,
          ...sides,
          ...extra,
          courtId: input.courtId,
          queuePosition: input.courtId !== null ? Number.MAX_SAFE_INTEGER : null,
          matchNumber: (last?.n ?? 0) + 1,
        })
        .returning()
        .get();
      for (const side of ['red', 'white'] as const) {
        const feeder = from[side];
        if (!feeder) continue;
        tx.update(matches)
          .set(
            feeder.loser
              ? { loserNextMatchId: m.id, loserNextSide: side }
              : { nextMatchId: m.id, nextSide: side },
          )
          .where(eq(matches.id, feeder.match.id))
          .run();
        // A match that has already ended puts its winner or loser in straight away.
        advanceWinner(tx, feeder.match.id);
      }
      if (input.courtId !== null) normalizeQueue(tx, input.courtId);
      return m.id;
    });
    this.opts.onChanged(input.courtId !== null ? [input.courtId] : []);
    return this.requireMatchDto(matchId);
  }

  /** An earlier match in this division whose winner (or loser) can fill a side of a new match. */
  private requireFeeder(id: number, divisionId: number, loser: boolean) {
    const m = this.db.select().from(matches).where(eq(matches.id, id)).get();
    if (!m || m.divisionId !== divisionId) {
      throw new HttpError(400, 'VALIDATION', "The earlier match must be in this match's division");
    }
    const name = `Match ${m.matchNumber ?? m.id}`;
    const who = loser ? 'loser' : 'winner';
    if (m.pool !== null) {
      throw new HttpError(
        400,
        'VALIDATION',
        `${name} is a pool match, which can end in a draw, so it has no ${who} to move on`,
      );
    }
    const linked = loser ? m.loserNextMatchId : m.nextMatchId;
    if (linked !== null) {
      const next = this.db
        .select({ matchNumber: matches.matchNumber, id: matches.id })
        .from(matches)
        .where(eq(matches.id, linked))
        .get();
      throw conflict(
        'ALREADY_LINKED',
        `${name}'s ${who} already goes on to match ${next?.matchNumber ?? next?.id ?? ''}`,
      );
    }
    return m;
  }

  /**
   * A pool (round-robin) of teams: every pairing becomes a team match, in rounds so no
   * team fights twice in a row where it can be avoided. Pool matches may end in hikiwake.
   */
  createPool(raw: unknown): AdminMatchDto[] {
    const input = parse(createPoolSchema, raw);
    const t = this.requireTournament();
    const division = this.requireDivision(input.divisionId);
    if (division.tournamentId !== t.id) {
      throw new HttpError(400, 'VALIDATION', 'The division must belong to this tournament');
    }
    if (division.format !== 'team') {
      throw new HttpError(400, 'VALIDATION', 'Pools are for team divisions');
    }
    if (input.courtId !== null) this.requireCourt(input.courtId, t.id);
    const teams = input.teamIds.map((id) => this.requireTeam(id, division.id));
    const taken = this.db
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.divisionId, division.id), eq(matches.pool, input.name)))
      .get();
    if (taken)
      throw conflict('POOL_EXISTS', `${division.name} already has a pool named ${input.name}`);

    const ids = this.db.transaction((tx) => {
      const last = tx
        .select({ n: max(matches.matchNumber) })
        .from(matches)
        .where(eq(matches.tournamentId, t.id))
        .get();
      let number = last?.n ?? 0;
      const created = roundRobinPairs(teams.length).flatMap(([a, b]) => {
        const red = teams[a];
        const white = teams[b];
        if (!red || !white) return [];
        const lineup = {
          red: this.rosterIds(red.id, division.teamSize),
          white: this.rosterIds(white.id, division.teamSize),
        };
        return tx
          .insert(matches)
          .values({
            tournamentId: t.id,
            divisionId: division.id,
            format: 'team',
            redTeamId: red.id,
            whiteTeamId: white.id,
            lineupJson: JSON.stringify(lineup),
            pool: input.name,
            label: input.name,
            courtId: input.courtId,
            // Ties on queue position fall back to id, so pairings queue in round order.
            queuePosition: input.courtId !== null ? Number.MAX_SAFE_INTEGER : null,
            matchNumber: ++number,
          })
          .returning({ id: matches.id })
          .get().id;
      });
      if (input.courtId !== null) normalizeQueue(tx, input.courtId);
      return created;
    });
    this.opts.onChanged(input.courtId !== null ? [input.courtId] : []);
    return ids.map((id) => this.requireMatchDto(id));
  }

  private requireTeam(id: number, divisionId: number) {
    const team = this.db.select().from(teams).where(eq(teams.id, id)).get();
    if (!team || team.divisionId !== divisionId) {
      throw new HttpError(400, 'VALIDATION', "Both teams must be in this match's division");
    }
    return team;
  }

  /** The roster as player ids per position, null where a position is empty. */
  private rosterIds(teamId: number, size: number): (number | null)[] {
    const members = this.db
      .select({ position: teamMembers.position, playerId: teamMembers.playerId })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId))
      .all();
    return Array.from(
      { length: size },
      (_, i) => members.find((x) => x.position === i)?.playerId ?? null,
    );
  }

  /** Move a waiting match to the end of another court's queue, or unassign it (null). */
  assignCourt(matchId: number, raw: unknown): AdminMatchDto {
    const input = parse(assignCourtSchema, raw);
    const m = this.requireWaitingMatch(matchId);
    if (input.courtId !== null) this.requireCourt(input.courtId, m.tournamentId);
    if (m.courtId === input.courtId) return this.requireMatchDto(matchId);
    this.db.transaction((tx) => {
      tx.update(matches)
        .set({
          courtId: input.courtId,
          queuePosition: input.courtId !== null ? Number.MAX_SAFE_INTEGER : null,
          status: 'scheduled',
        })
        .where(eq(matches.id, matchId))
        .run();
      if (m.courtId !== null) normalizeQueue(tx, m.courtId);
      if (input.courtId !== null) normalizeQueue(tx, input.courtId);
    });
    this.opts.onChanged([m.courtId, input.courtId].filter((c): c is number => c !== null));
    return this.requireMatchDto(matchId);
  }

  /** Set a court's queue order. The list must contain exactly the court's waiting matches. */
  reorderQueue(courtId: number, raw: unknown): void {
    const input = parse(queueOrderSchema, raw);
    const t = this.requireTournament();
    this.requireCourt(courtId, t.id);
    const waiting = courtQueue(this.db, courtId).map((m) => m.id);
    const same =
      waiting.length === input.matchIds.length &&
      new Set(input.matchIds).size === input.matchIds.length &&
      input.matchIds.every((id) => waiting.includes(id));
    if (!same) {
      throw conflict(
        'QUEUE_CHANGED',
        'The queue changed while you were editing. Refresh and try again.',
      );
    }
    this.db.transaction((tx) => {
      input.matchIds.forEach((id, i) => {
        tx.update(matches).set({ queuePosition: i }).where(eq(matches.id, id)).run();
      });
      normalizeQueue(tx, courtId);
    });
    this.opts.onChanged([courtId]);
  }

  /** Who kept the score sheet, for the report: any time, even after the match. */
  setRecordedBy(matchId: number, name: string): AdminMatchDto {
    const m = this.db.select({ id: matches.id }).from(matches).where(eq(matches.id, matchId)).get();
    if (!m) throw notFound('Match');
    this.db
      .update(matches)
      .set({ recordedBy: name || null })
      .where(eq(matches.id, matchId))
      .run();
    this.opts.onChanged([]);
    return this.getMatch(matchId);
  }

  /** Only matches that have never been loaded can be deleted, and never bracket matches. */
  deleteMatch(matchId: number): void {
    const m = this.requireWaitingMatch(matchId);
    if (m.bracketId !== null) {
      throw conflict(
        'IN_BRACKET',
        'This match is part of a bracket. Regenerate the bracket to change it.',
      );
    }
    this.db.transaction((tx) => {
      // Matches whose winners or losers would have come here no longer lead anywhere.
      tx.update(matches)
        .set({ nextMatchId: null, nextSide: null })
        .where(eq(matches.nextMatchId, matchId))
        .run();
      tx.update(matches)
        .set({ loserNextMatchId: null, loserNextSide: null })
        .where(eq(matches.loserNextMatchId, matchId))
        .run();
      tx.delete(matches).where(eq(matches.id, matchId)).run();
      if (m.courtId !== null) normalizeQueue(tx, m.courtId);
    });
    this.opts.onChanged(m.courtId !== null ? [m.courtId] : []);
  }

  // ---- helpers ------------------------------------------------------------------

  private requireTournament(tournamentId?: number): TournamentDto {
    const t = this.tournament(tournamentId);
    if (!t && tournamentId !== undefined) throw notFound('Tournament');
    if (!t) throw new HttpError(409, 'NO_TOURNAMENT', 'Create a tournament first');
    return t;
  }

  private requirePlayer(id: number) {
    const p = this.db.select().from(players).where(eq(players.id, id)).get();
    if (!p) throw notFound('Player');
    return p;
  }

  private requireDivision(id: number) {
    const d = this.db.select().from(divisions).where(eq(divisions.id, id)).get();
    if (!d) throw notFound('Division');
    return d;
  }

  private requireCourt(id: number, tournamentId: number) {
    const c = this.db
      .select()
      .from(courts)
      .where(and(eq(courts.id, id), eq(courts.tournamentId, tournamentId)))
      .get();
    if (!c) throw notFound('Court');
    return c;
  }

  private requireWaitingMatch(id: number) {
    const m = this.db.select().from(matches).where(eq(matches.id, id)).get();
    if (!m) throw notFound('Match');
    if (m.status !== 'scheduled' && m.status !== 'on_deck') {
      throw conflict('MATCH_STARTED', 'Only matches that are still waiting can be changed here.');
    }
    return m;
  }

  getMatch(id: number): AdminMatchDto {
    return this.requireMatchDto(id);
  }

  private requireMatchDto(id: number): AdminMatchDto {
    const m = selectMatches(this.db, eq(matches.id, id))[0];
    if (!m) throw notFound('Match');
    return m;
  }

  private assertNotDuplicate(tournamentId: number, key: string, exceptId: number | null): void {
    const conditions: SQL[] = [
      eq(players.tournamentId, tournamentId),
      eq(players.normalizedKey, key),
    ];
    if (exceptId !== null) conditions.push(ne(players.id, exceptId));
    const dup = this.db
      .select()
      .from(players)
      .where(and(...conditions))
      .get();
    if (dup) {
      const counts = this.matchCountsByPlayer(tournamentId);
      throw conflict(
        'DUPLICATE_PLAYER',
        `${dup.name}${dup.dojo ? ` (${dup.dojo})` : ''} is already registered.`,
        {
          existing: this.toPlayerDto(
            dup,
            counts.get(dup.id) ?? 0,
            this.shimpanCourts(tournamentId).get(dup.id),
          ),
        },
      );
    }
  }

  private matchCountsByPlayer(tournamentId: number): Map<number, number> {
    const entryPlayer = new Map(
      this.db
        .select({ id: divisionEntries.id, playerId: divisionEntries.playerId })
        .from(divisionEntries)
        .innerJoin(divisions, eq(divisions.id, divisionEntries.divisionId))
        .where(eq(divisions.tournamentId, tournamentId))
        .all()
        .map((e) => [e.id, e.playerId]),
    );
    const counts = new Map<number, number>();
    const ids = [...entryPlayer.keys()];
    if (ids.length === 0) return counts;
    const rows = this.db
      .select({ red: matches.redEntryId, white: matches.whiteEntryId })
      .from(matches)
      .where(
        and(
          eq(matches.tournamentId, tournamentId),
          or(inArray(matches.redEntryId, ids), inArray(matches.whiteEntryId, ids)),
        ),
      )
      .all();
    for (const r of rows) {
      for (const entryId of [r.red, r.white]) {
        const playerId = entryId !== null ? entryPlayer.get(entryId) : undefined;
        if (playerId !== undefined) counts.set(playerId, (counts.get(playerId) ?? 0) + 1);
      }
    }
    return counts;
  }

  private toPlayerDto(
    p: typeof players.$inferSelect,
    matchCount: number,
    shimpanCourts: number[] = [],
  ): PlayerDto {
    return {
      id: p.id,
      name: p.name,
      dojo: p.dojo,
      rank: p.rank,
      notes: p.notes,
      isShimpan: p.isShimpan,
      shimpanCourts,
      matchCount,
    };
  }
}

function ensureEntry(tx: Executor, divisionId: number, playerId: number): number {
  const existing = tx
    .select({ id: divisionEntries.id })
    .from(divisionEntries)
    .where(and(eq(divisionEntries.divisionId, divisionId), eq(divisionEntries.playerId, playerId)))
    .get();
  if (existing) return existing.id;
  return tx.insert(divisionEntries).values({ divisionId, playerId }).returning().get().id;
}

/** A timestamp later than every tournament's, so the activated one is clearly current. */
function nextActivation(tx: Executor): number {
  const last = tx
    .select({ at: max(tournaments.activatedAt) })
    .from(tournaments)
    .get();
  return Math.max(Date.now(), (last?.at ?? 0) + 1);
}
