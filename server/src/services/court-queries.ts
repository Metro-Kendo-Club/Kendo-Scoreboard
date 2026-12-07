import {
  enchoOverrideSchema,
  parseShimpanIds,
  projectMatch,
  resolveShimpan,
  shimpanIdList,
  type ShimpanIds,
  type ShimpanPerson,
  roundLabel,
  teamScore,
  type CompetitorInfo,
  type Lineup,
  type AdminMatchDto,
  type CourtInfo,
  type CourtSnapshot,
  type MatchState,
  type MatchSummary,
  type Side,
} from '@kendo/shared';
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Db, Executor } from '../db/client.js';
import { loadMatchEvents } from '../db/event-store.js';
import {
  brackets,
  courts,
  divisionEntries,
  divisions,
  matches,
  players,
  teams,
  tournaments,
} from '../db/schema.js';

/**
 * One tournament runs at a time: the most recently created or reopened one (ties, e.g.
 * data from before reopening existed, go to the newest).
 */
export function currentTournamentId(db: Executor): number | null {
  const row = db
    .select({ id: tournaments.id })
    .from(tournaments)
    .orderBy(desc(tournaments.activatedAt), desc(tournaments.id))
    .limit(1)
    .get();
  return row?.id ?? null;
}

export function findCourtByNumber(db: Db, courtNumber: number): CourtInfo | null {
  const tournamentId = currentTournamentId(db);
  if (tournamentId === null) return null;
  const row = db
    .select({ id: courts.id, number: courts.number, name: courts.name })
    .from(courts)
    .where(and(eq(courts.tournamentId, tournamentId), eq(courts.number, courtNumber)))
    .get();
  return row ?? null;
}

const redEntry = alias(divisionEntries, 'red_entry');
const whiteEntry = alias(divisionEntries, 'white_entry');
const redPlayer = alias(players, 'red_player');
const whitePlayer = alias(players, 'white_player');
const redTeam = alias(teams, 'red_team');
const whiteTeam = alias(teams, 'white_team');

type LineupIds = { red: (number | null)[]; white: (number | null)[] };

/** A team match's stored lineup with names, or null. */
function resolveLineups(db: Executor, rows: { lineupJson: string | null }[]) {
  const parsed = rows.map((r) => (r.lineupJson ? (JSON.parse(r.lineupJson) as LineupIds) : null));
  const ids = [...new Set(parsed.flatMap((l) => (l ? [...l.red, ...l.white] : [])))].filter(
    (x): x is number => x !== null,
  );
  const byId = new Map(
    ids.length === 0
      ? []
      : db
          .select({ id: players.id, name: players.name, rank: players.rank })
          .from(players)
          .where(inArray(players.id, ids))
          .all()
          .map((p) => [p.id, { playerId: p.id, name: p.name, rank: p.rank }] as const),
  );
  return parsed.map((l): Lineup | null =>
    l
      ? {
          red: l.red.map((id) => (id === null ? null : (byId.get(id) ?? null))),
          white: l.white.map((id) => (id === null ? null : (byId.get(id) ?? null))),
        }
      : null,
  );
}

/** Name, dojo and rank of each player id in `ids`, for showing shimpan. */
export function shimpanPeople(
  db: Executor,
  ids: (ShimpanIds | null)[],
): (playerId: number) => ShimpanPerson | undefined {
  const wanted = [
    ...new Set(ids.flatMap((s) => (s ? shimpanIdList(s) : [])).filter((x) => x !== null)),
  ];
  const byId = new Map(
    wanted.length === 0
      ? []
      : db
          .select({
            playerId: players.id,
            name: players.name,
            dojo: players.dojo,
            rank: players.rank,
          })
          .from(players)
          .where(inArray(players.id, wanted))
          .all()
          .map((p) => [p.playerId, p] as const),
  );
  return (id) => byId.get(id);
}

/** Matches with player, division and court details, in queue order. */
export function selectMatches(db: Executor, where: SQL | undefined): AdminMatchDto[] {
  const rows = db
    .select({
      format: matches.format,
      label: matches.label,
      pool: matches.pool,
      stateJson: matches.stateJson,
      lineupJson: matches.lineupJson,
      shimpanJson: matches.shimpanJson,
      recordedBy: matches.recordedBy,
      rulesOverrideJson: matches.rulesOverrideJson,
      redTeamId: matches.redTeamId,
      redTeamName: redTeam.name,
      whiteTeamId: matches.whiteTeamId,
      whiteTeamName: whiteTeam.name,
      id: matches.id,
      matchNumber: matches.matchNumber,
      divisionId: matches.divisionId,
      divisionName: divisions.name,
      bracketId: matches.bracketId,
      nextMatchId: matches.nextMatchId,
      loserNextMatchId: matches.loserNextMatchId,
      bracketSize: brackets.size,
      round: matches.round,
      slot: matches.slot,
      status: matches.status,
      courtId: matches.courtId,
      courtNumber: courts.number,
      queuePosition: matches.queuePosition,
      winnerSide: matches.winnerSide,
      resultType: matches.resultType,
      completedAt: matches.completedAt,
      redEntryId: matches.redEntryId,
      redPlayerId: redPlayer.id,
      redName: redPlayer.name,
      redDojo: redPlayer.dojo,
      whiteEntryId: matches.whiteEntryId,
      whitePlayerId: whitePlayer.id,
      whiteName: whitePlayer.name,
      whiteDojo: whitePlayer.dojo,
    })
    .from(matches)
    .leftJoin(divisions, eq(divisions.id, matches.divisionId))
    .leftJoin(brackets, eq(brackets.id, matches.bracketId))
    .leftJoin(courts, eq(courts.id, matches.courtId))
    .leftJoin(redEntry, eq(redEntry.id, matches.redEntryId))
    .leftJoin(redPlayer, eq(redPlayer.id, redEntry.playerId))
    .leftJoin(whiteEntry, eq(whiteEntry.id, matches.whiteEntryId))
    .leftJoin(whitePlayer, eq(whitePlayer.id, whiteEntry.playerId))
    .leftJoin(redTeam, eq(redTeam.id, matches.redTeamId))
    .leftJoin(whiteTeam, eq(whiteTeam.id, matches.whiteTeamId))
    .where(where)
    .orderBy(sql`${matches.queuePosition} is null`, asc(matches.queuePosition), asc(matches.id))
    .all();
  const lineups = resolveLineups(db, rows);
  const shimpanIds = rows.map((r) => parseShimpanIds(r.shimpanJson));
  const person = shimpanPeople(db, shimpanIds);
  // Earlier matches whose winners or losers fill each side.
  const ids = rows.map((r) => r.id);
  const fromRows =
    rows.length === 0
      ? []
      : db
          .select({
            id: matches.id,
            matchNumber: matches.matchNumber,
            nextMatchId: matches.nextMatchId,
            nextSide: matches.nextSide,
            loserNextMatchId: matches.loserNextMatchId,
            loserNextSide: matches.loserNextSide,
          })
          .from(matches)
          .where(or(inArray(matches.nextMatchId, ids), inArray(matches.loserNextMatchId, ids)))
          .all();
  const fromOf = (id: number, side: Side) => {
    const w = fromRows.find((x) => x.nextMatchId === id && x.nextSide === side);
    if (w) return { id: w.id, matchNumber: w.matchNumber, loser: false };
    const l = fromRows.find((x) => x.loserNextMatchId === id && x.loserNextSide === side);
    return l ? { id: l.id, matchNumber: l.matchNumber, loser: true } : null;
  };
  const team = (id: number | null, name: string | null): CompetitorInfo | null =>
    id !== null && name !== null
      ? { entryId: id, playerId: null, teamId: id, name, dojo: '' }
      : null;
  return rows.map((r, i): AdminMatchDto => {
    const override = r.rulesOverrideJson
      ? enchoOverrideSchema.safeParse(JSON.parse(r.rulesOverrideJson))
      : null;
    return {
      format: r.format,
      lineup: lineups[i] ?? null,
      shimpan: resolveShimpan(shimpanIds[i] ?? null, person),
      label: r.label,
      recordedBy: r.recordedBy,
      encho: override?.success ? override.data : null,
      id: r.id,
      matchNumber: r.matchNumber,
      divisionId: r.divisionId,
      divisionName: r.divisionName,
      bracketId: r.bracketId,
      round: r.round,
      roundLabel:
        r.label ??
        (r.round !== null && r.bracketSize !== null
          ? roundLabel(r.round, Math.log2(r.bracketSize))
          : null),
      slot: r.slot,
      started: (r.status === 'in_progress' || r.status === 'completed') && r.resultType !== 'bye',
      status: r.status,
      courtId: r.courtId,
      courtNumber: r.courtNumber,
      queuePosition: r.queuePosition,
      winnerSide: r.winnerSide,
      resultType: r.resultType,
      completedAt: r.completedAt,
      pool: r.pool,
      nextMatchId: r.nextMatchId,
      loserNextMatchId: r.loserNextMatchId,
      from: { red: fromOf(r.id, 'red'), white: fromOf(r.id, 'white') },
      teamTally:
        r.format === 'team' && r.stateJson && r.status === 'completed'
          ? teamScore(JSON.parse(r.stateJson) as MatchState)
          : null,
      red:
        r.format === 'team'
          ? team(r.redTeamId, r.redTeamName)
          : r.redEntryId !== null && r.redName !== null && r.redPlayerId !== null
            ? {
                entryId: r.redEntryId,
                playerId: r.redPlayerId,
                teamId: null,
                name: r.redName,
                dojo: r.redDojo ?? '',
              }
            : null,
      white:
        r.format === 'team'
          ? team(r.whiteTeamId, r.whiteTeamName)
          : r.whiteEntryId !== null && r.whiteName !== null && r.whitePlayerId !== null
            ? {
                entryId: r.whiteEntryId,
                playerId: r.whitePlayerId,
                teamId: null,
                name: r.whiteName,
                dojo: r.whiteDojo ?? '',
              }
            : null,
    };
  });
}

/** Screens only need the summary; keep socket payloads small. */
const toSummary = (m: AdminMatchDto): MatchSummary => ({
  id: m.id,
  matchNumber: m.matchNumber,
  divisionName: m.divisionName,
  round: m.round,
  roundLabel: m.roundLabel,
  format: m.format,
  status: m.status,
  red: m.red,
  white: m.white,
  lineup: m.lineup,
  shimpan: m.shimpan,
});

export function matchSummary(db: Db, matchId: number): MatchSummary | null {
  const m = selectMatches(db, eq(matches.id, matchId))[0];
  return m ? toSummary(m) : null;
}

export const waitingOnCourt = (courtId: number) =>
  and(eq(matches.courtId, courtId), inArray(matches.status, ['scheduled', 'on_deck']));

export function courtQueue(db: Db, courtId: number): MatchSummary[] {
  return selectMatches(db, waitingOnCourt(courtId)).map(toSummary);
}

/** Cached projection if present, otherwise a replay of the log. */
export function matchState(db: Db, matchId: number): MatchState {
  const row = db
    .select({ stateJson: matches.stateJson })
    .from(matches)
    .where(eq(matches.id, matchId))
    .get();
  if (row?.stateJson) return JSON.parse(row.stateJson) as MatchState;
  return projectMatch(loadMatchEvents(db, matchId));
}

export function courtSnapshot(db: Db, courtId: number, now: number): CourtSnapshot | null {
  const court = db.select().from(courts).where(eq(courts.id, courtId)).get();
  if (!court) return null;
  const summary = court.currentMatchId !== null ? matchSummary(db, court.currentMatchId) : null;
  return {
    court: { id: court.id, number: court.number, name: court.name },
    current: summary ? { match: summary, state: matchState(db, summary.id) } : null,
    queue: courtQueue(db, court.id),
    serverNow: now,
  };
}
