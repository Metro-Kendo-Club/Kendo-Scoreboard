import {
  parseTeamRoster,
  playerKey,
  saveTeamSchema,
  teamRosterSchema,
  type RosterMember,
  type TeamDto,
  type TeamRosterPreviewDto,
  type TeamRosterResultDto,
} from '@kendo/shared';
import { and, asc, count, eq, inArray, or } from 'drizzle-orm';
import type { Db, Executor } from '../db/client.js';
import { divisions, matches, players, teamMembers, teams } from '../db/schema.js';
import { conflict, HttpError, notFound, parse } from '../http/errors.js';
import { currentTournamentId } from './court-queries.js';

const teamSizeOf = (d: { teamSize: number }) => (d.teamSize === 3 ? 3 : 5);

/** Teams and their rosters in team divisions. */
export class TeamService {
  constructor(
    private readonly db: Db,
    private readonly onChanged: () => void,
    /** A team's sheet was replaced; `before` is its old sheet, one player id per position. */
    private readonly onSheetChanged: (teamId: number, before: (number | null)[]) => void,
  ) {}

  listTeams(tournamentId?: number): TeamDto[] {
    const id = tournamentId ?? this.tournamentId();
    const rows = this.db
      .select({ id: teams.id, name: teams.name, divisionId: teams.divisionId })
      .from(teams)
      .innerJoin(divisions, eq(divisions.id, teams.divisionId))
      .where(eq(divisions.tournamentId, id))
      .orderBy(asc(teams.id))
      .all();
    if (rows.length === 0) return [];
    const ids = rows.map((t) => t.id);
    const members = this.db
      .select({
        teamId: teamMembers.teamId,
        position: teamMembers.position,
        playerId: players.id,
        name: players.name,
        rank: players.rank,
      })
      .from(teamMembers)
      .innerJoin(players, eq(players.id, teamMembers.playerId))
      .where(inArray(teamMembers.teamId, ids))
      .orderBy(asc(teamMembers.position))
      .all();
    const used = new Map<number, number>();
    const finished = new Map<number, number>();
    for (const m of this.db
      .select({ red: matches.redTeamId, white: matches.whiteTeamId, status: matches.status })
      .from(matches)
      .where(or(inArray(matches.redTeamId, ids), inArray(matches.whiteTeamId, ids)))
      .all()) {
      for (const t of [m.red, m.white]) {
        if (t === null) continue;
        used.set(t, (used.get(t) ?? 0) + 1);
        if (m.status === 'completed') finished.set(t, (finished.get(t) ?? 0) + 1);
      }
    }
    return rows.map((t) => ({
      ...t,
      members: members
        .filter((m) => m.teamId === t.id)
        .map(({ position, playerId, name, rank }) => ({ position, playerId, name, rank })),
      matchCount: used.get(t.id) ?? 0,
      finishedCount: finished.get(t.id) ?? 0,
    }));
  }

  previewRoster(raw: unknown): TeamRosterPreviewDto {
    const input = parse(teamRosterSchema, raw);
    const division = this.requireTeamDivision(input.divisionId);
    const parsed = parseTeamRoster(input.text, input.numberPrefix, teamSizeOf(division));
    const existing = this.teamIdsByName(this.db, division.id);
    return {
      teams: parsed.teams.map((t) => ({
        ...t,
        status: existing.has(t.name.toLowerCase()) ? ('update' as const) : ('new' as const),
      })),
      errors: parsed.errors,
    };
  }

  /**
   * Create or update every team in the paste. A team's roster is replaced by the pasted
   * one; players are matched by name within the tournament and created when new.
   */
  commitRoster(raw: unknown): TeamRosterResultDto {
    const input = parse(teamRosterSchema, raw);
    const division = this.requireTeamDivision(input.divisionId);
    const parsed = parseTeamRoster(input.text, input.numberPrefix, teamSizeOf(division));
    if (parsed.teams.length === 0) {
      throw new HttpError(400, 'VALIDATION', 'No teams found in the pasted text');
    }
    const result: TeamRosterResultDto = { teamsCreated: 0, teamsUpdated: 0, playersCreated: 0 };
    const replaced = new Map<number, (number | null)[]>();
    this.db.transaction((tx) => {
      const existing = this.teamIdsByName(tx, division.id);
      for (const t of parsed.teams) {
        let teamId = existing.get(t.name.toLowerCase());
        if (teamId === undefined) {
          teamId = tx
            .insert(teams)
            .values({ divisionId: division.id, name: t.name })
            .returning()
            .get().id;
          result.teamsCreated++;
        } else {
          replaced.set(teamId, sheetOf(tx, teamId, teamSizeOf(division)));
          tx.delete(teamMembers).where(eq(teamMembers.teamId, teamId)).run();
          result.teamsUpdated++;
        }
        for (const [position, member] of t.members.entries()) {
          if (!member) continue;
          const playerId = findOrCreatePlayer(
            tx,
            division.tournamentId,
            member,
            () => result.playersCreated++,
          );
          tx.insert(teamMembers).values({ teamId, playerId, position }).run();
        }
      }
    });
    for (const [teamId, before] of replaced) this.onSheetChanged(teamId, before);
    this.onChanged();
    return result;
  }

  /** Create a team, or rename and re-pick an existing one, from registered players. */
  saveTeam(raw: unknown): TeamDto {
    const input = parse(saveTeamSchema, raw);
    const division = this.requireTeamDivision(input.divisionId);
    const size = teamSizeOf(division);
    if (input.playerIds.length > size) {
      throw new HttpError(400, 'VALIDATION', `${division.name} teams have ${size} players at most`);
    }
    const ids = input.playerIds.filter((x) => x !== null);
    const found = this.db
      .select({ id: players.id })
      .from(players)
      .where(and(inArray(players.id, ids), eq(players.tournamentId, division.tournamentId)))
      .all();
    if (found.length !== ids.length) throw notFound('Player');
    const sameName = this.teamIdsByName(this.db, division.id).get(input.name.toLowerCase());
    if (sameName !== undefined && sameName !== input.teamId) {
      throw conflict('TEAM_EXISTS', `${input.name} already exists in ${division.name}`);
    }
    if (input.teamId !== undefined) {
      const team = this.db.select().from(teams).where(eq(teams.id, input.teamId)).get();
      if (!team || team.divisionId !== division.id) throw notFound('Team');
    }
    let before: (number | null)[] | undefined;
    const teamId = this.db.transaction((tx) => {
      let id = input.teamId;
      if (id === undefined) {
        id = tx
          .insert(teams)
          .values({ divisionId: division.id, name: input.name })
          .returning()
          .get().id;
      } else {
        tx.update(teams).set({ name: input.name }).where(eq(teams.id, id)).run();
        before = sheetOf(tx, id, size);
        tx.delete(teamMembers).where(eq(teamMembers.teamId, id)).run();
      }
      for (const [position, playerId] of input.playerIds.entries()) {
        if (playerId === null) continue;
        tx.insert(teamMembers).values({ teamId: id, playerId, position }).run();
      }
      return id;
    });
    if (before) this.onSheetChanged(teamId, before);
    this.onChanged();
    const saved = this.listTeams(division.tournamentId).find((t) => t.id === teamId);
    if (!saved) throw notFound('Team');
    return saved;
  }

  deleteTeam(id: number): void {
    const team = this.db.select().from(teams).where(eq(teams.id, id)).get();
    if (!team) throw notFound('Team');
    const used = this.db
      .select({ n: count() })
      .from(matches)
      .where(or(eq(matches.redTeamId, id), eq(matches.whiteTeamId, id)))
      .get();
    if ((used?.n ?? 0) > 0) {
      throw conflict('TEAM_IN_MATCHES', `${team.name} is in a match. Delete the match first.`);
    }
    this.db.delete(teams).where(eq(teams.id, id)).run();
    this.onChanged();
  }

  private teamIdsByName(db: Executor, divisionId: number): Map<string, number> {
    return new Map(
      db
        .select({ id: teams.id, name: teams.name })
        .from(teams)
        .where(eq(teams.divisionId, divisionId))
        .all()
        .map((t) => [t.name.toLowerCase(), t.id]),
    );
  }

  private requireTeamDivision(id: number) {
    const d = this.db
      .select()
      .from(divisions)
      .where(and(eq(divisions.id, id), eq(divisions.tournamentId, this.tournamentId())))
      .get();
    if (!d) throw notFound('Division');
    if (d.format !== 'team') {
      throw new HttpError(400, 'VALIDATION', `${d.name} is not a team division`);
    }
    return d;
  }

  private tournamentId(): number {
    const id = currentTournamentId(this.db);
    if (id === null) throw new HttpError(409, 'NO_TOURNAMENT', 'Create a tournament first');
    return id;
  }
}

/** A team's sheet: the player id at each position, null where it is empty. */
export function sheetOf(db: Executor, teamId: number, size: number): (number | null)[] {
  const members = db
    .select({ position: teamMembers.position, playerId: teamMembers.playerId })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, teamId))
    .all();
  return Array.from(
    { length: size },
    (_, i) => members.find((m) => m.position === i)?.playerId ?? null,
  );
}

/**
 * The tournament's player with this name. With a dojo: that name at that dojo, else the
 * same name registered without a dojo (which takes the dojo). Without one: an exact name
 * match with no dojo first, then the only player of that name at any dojo. Otherwise a
 * new player. The roster's rank wins over a stored one, since the roster is the latest word.
 */
function findOrCreatePlayer(
  tx: Executor,
  tournamentId: number,
  member: RosterMember,
  onCreated: () => void,
): number {
  // Keys are "name|dojo", so every player of this name starts with the no-dojo key.
  const noDojoKey = playerKey(member.name, '');
  const key = member.dojo ? playerKey(member.name, member.dojo) : noDojoKey;
  const candidates = tx
    .select({ id: players.id, key: players.normalizedKey, rank: players.rank })
    .from(players)
    .where(eq(players.tournamentId, tournamentId))
    .all()
    .filter((p) => p.key.startsWith(noDojoKey));
  const match = member.dojo
    ? (candidates.find((p) => p.key === key) ?? candidates.find((p) => p.key === noDojoKey))
    : (candidates.find((p) => p.key === key) ??
      (candidates.length === 1 ? candidates[0] : undefined));
  if (match) {
    const changes = {
      ...(member.rank && member.rank !== match.rank && { rank: member.rank }),
      ...(member.dojo && match.key !== key && { dojo: member.dojo, normalizedKey: key }),
    };
    if (Object.keys(changes).length > 0) {
      tx.update(players).set(changes).where(eq(players.id, match.id)).run();
    }
    return match.id;
  }
  onCreated();
  return tx
    .insert(players)
    .values({
      tournamentId,
      name: member.name,
      dojo: member.dojo ?? '',
      rank: member.rank,
      normalizedKey: key,
    })
    .returning()
    .get().id;
}
