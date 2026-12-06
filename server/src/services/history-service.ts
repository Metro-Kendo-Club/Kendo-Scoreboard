import {
  describeEvents,
  scoreLog,
  scoreSummary,
  teamSummary,
  type AdminMatchDto,
  type MatchHistoryDto,
  type MatchLogDto,
  type PlayerHistoryDto,
  type PlayerMatchDto,
  type ScoreLogBoutDto,
} from '@kendo/shared';
import { and, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { loadMatchEvents } from '../db/event-store.js';
import { courts, divisionEntries, matches, players } from '../db/schema.js';
import { HttpError, notFound } from '../http/errors.js';
import { currentTournamentId, matchState, selectMatches } from './court-queries.js';

/** Read-only views of what happened: tournament history, per player, per match. */
export class HistoryService {
  constructor(private readonly db: Db) {}

  /** Every real match (no byes) with its score, in match-number order. */
  tournamentHistory(forTournament?: number): MatchHistoryDto[] {
    const tournamentId = forTournament ?? this.tournamentId();
    return selectMatches(
      this.db,
      and(
        eq(matches.tournamentId, tournamentId),
        or(isNull(matches.resultType), ne(matches.resultType, 'bye')),
      ),
    )
      .sort((a, b) => (a.matchNumber ?? 0) - (b.matchNumber ?? 0))
      .map((m) => this.withScore(m));
  }

  /** Every real match in one division, in match-number order. */
  divisionHistory(divisionId: number): MatchHistoryDto[] {
    return selectMatches(
      this.db,
      and(
        eq(matches.divisionId, divisionId),
        or(isNull(matches.resultType), ne(matches.resultType, 'bye')),
      ),
    )
      .sort((a, b) => (a.matchNumber ?? 0) - (b.matchNumber ?? 0))
      .map((m) => this.withScore(m));
  }

  playerHistory(playerId: number): PlayerHistoryDto {
    const p = this.db.select().from(players).where(eq(players.id, playerId)).get();
    if (!p) throw notFound('Player');
    const entryIds = this.db
      .select({ id: divisionEntries.id })
      .from(divisionEntries)
      .where(eq(divisionEntries.playerId, playerId))
      .all()
      .map((e) => e.id);

    const list: PlayerMatchDto[] =
      entryIds.length === 0
        ? []
        : selectMatches(
            this.db,
            and(
              or(inArray(matches.redEntryId, entryIds), inArray(matches.whiteEntryId, entryIds)),
              or(isNull(matches.resultType), ne(matches.resultType, 'bye')),
            ),
          )
            .sort((a, b) => (a.matchNumber ?? 0) - (b.matchNumber ?? 0))
            .map((m) => {
              const side = m.red && entryIds.includes(m.red.entryId) ? 'red' : 'white';
              const opponent = side === 'red' ? m.white : m.red;
              const won = m.status === 'completed' && m.winnerSide ? m.winnerSide === side : null;
              return { ...this.withScore(m), side, opponent, won };
            });

    return {
      player: { id: p.id, name: p.name, dojo: p.dojo, rank: p.rank },
      matches: list,
      wins: list.filter((m) => m.won === true).length,
      losses: list.filter((m) => m.won === false).length,
    };
  }

  matchLog(matchId: number): MatchLogDto {
    const m = selectMatches(this.db, eq(matches.id, matchId))[0];
    if (!m) throw notFound('Match');
    const courtNumbers = new Map(
      this.db
        .select({ id: courts.id, number: courts.number })
        .from(courts)
        .all()
        .map((c) => [c.id, c.number]),
    );
    const names = new Map(
      this.db
        .select({ id: players.id, name: players.name })
        .from(players)
        .innerJoin(matches, eq(matches.tournamentId, players.tournamentId))
        .where(eq(matches.id, matchId))
        .all()
        .map((p) => [p.id, p.name]),
    );
    const events = describeEvents(loadMatchEvents(this.db, matchId), {
      red: m.red,
      white: m.white,
      courtNumber: (id) => courtNumbers.get(id) ?? null,
      personName: (id) => names.get(id) ?? null,
      team: m.format === 'team',
    });
    return { match: this.withScore(m), events };
  }

  /** Every bout's points and hansoku still in effect, for correcting a finished match. */
  scoreLog(matchId: number): ScoreLogBoutDto[] {
    if (!this.db.select({ id: matches.id }).from(matches).where(eq(matches.id, matchId)).get()) {
      throw notFound('Match');
    }
    return scoreLog(loadMatchEvents(this.db, matchId), matchState(this.db, matchId));
  }

  private withScore(m: AdminMatchDto): MatchHistoryDto {
    const started = m.status === 'in_progress' || m.status === 'completed';
    if (!started) return { ...m, score: null };
    const state = matchState(this.db, m.id);
    return { ...m, score: scoreSummary(state), team: teamSummary(state) };
  }

  private tournamentId(): number {
    const id = currentTournamentId(this.db);
    if (id === null) throw new HttpError(409, 'NO_TOURNAMENT', 'Create a tournament first');
    return id;
  }
}
