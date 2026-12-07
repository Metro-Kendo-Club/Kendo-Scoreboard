import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import type {
  AdminMatchDto,
  BracketDto,
  ClientToServerEvents,
  CourtBoardDto,
  DivisionDto,
  EntryDto,
  MatchHistoryDto,
  MatchLogDto,
  PlayerDto,
  ServerToClientEvents,
  TeamDto,
  TeamRosterPreviewDto,
  TeamRosterResultDto,
  TournamentDto,
} from '@kendo/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../app.js';
import { PIN_HEADER } from './admin-routes.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

let dir: string;
let app: App;
let url: string;
const clients: Client[] = [];

async function start(adminPin: string | null = null) {
  dir = mkdtempSync(joinPath(tmpdir(), 'kendo-admin-'));
  app = await createApp({ dbPath: joinPath(dir, 'admin.db'), adminPin });
  await app.fastify.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.fastify.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Res<T> {
  status: number;
  body:
    | { ok: true; data: T }
    | { ok: false; error: { code: string; message: string; existing?: PlayerDto } };
}

async function api<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<Res<T>> {
  const r = await app.fastify.inject({
    method,
    url: path,
    headers,
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  return { status: r.statusCode, body: r.json() };
}

/** Call that must succeed; returns its data. */
async function ok<T>(
  method: Parameters<typeof api>[0],
  path: string,
  payload?: unknown,
): Promise<T> {
  const r = await api<T>(method, path, payload);
  if (!r.body.ok)
    throw new Error(`${method} ${path}: ${r.status} ${r.body.error.code} ${r.body.error.message}`);
  return r.body.data;
}

async function setup() {
  const t = await ok<TournamentDto>('POST', '/api/tournament', { name: 'Nationals 2026' });
  const div = await ok<DivisionDto>('POST', '/api/divisions', {
    name: 'Men Open',
    rules: { matchTimeMs: 180_000 },
  });
  const names = ['Ana Reyes', 'Ben Cruz', 'Carlo Lim', 'Dina Sy', 'Eli Go', 'Fe Tan'];
  const ps: PlayerDto[] = [];
  for (const name of names)
    ps.push(await ok<PlayerDto>('POST', '/api/players', { name, dojo: 'Metro Ken' }));
  const court = (n: number) => t.courts.find((c) => c.number === n)!.id;
  return { t, div, ps, court };
}

const board = () => ok<CourtBoardDto[]>('GET', '/api/courts/board');
const queueOf = async (courtNumber: number) =>
  (await board()).find((b) => b.court.number === courtNumber)!.queue;

describe('tournament setup', () => {
  it('starts empty and asks for a tournament before anything else', async () => {
    await start();
    expect(await ok('GET', '/api/tournament')).toBeNull();
    const r = await api('POST', '/api/players', { name: 'Ana' });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ ok: false, error: { code: 'NO_TOURNAMENT' } });
  });

  it('creates a tournament with numbered courts, defaulting to 4', async () => {
    await start();
    const t = await ok<TournamentDto>('POST', '/api/tournament', { name: 'Nationals' });
    expect(t.courts.map((c) => c.number)).toEqual([1, 2, 3, 4]);
    expect(t.pinRequired).toBe(false);
  });

  it('adds courts, and only removes courts without matches', async () => {
    await start();
    const { div, ps, court } = await setup();
    const t = await ok<TournamentDto>('PATCH', '/api/tournament', { courtCount: 6 });
    expect(t.courts).toHaveLength(6);
    await ok('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[0]!.id,
      whitePlayerId: ps[1]!.id,
      courtId: court(4),
    });
    const blocked = await api('PATCH', '/api/tournament', { courtCount: 3 });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ error: { code: 'COURT_IN_USE' } });
    expect((await ok<TournamentDto>('GET', '/api/tournament')).courts).toHaveLength(6);
    expect(
      (await ok<TournamentDto>('PATCH', '/api/tournament', { courtCount: 4 })).courts,
    ).toHaveLength(4);
  });

  it('returns readable validation errors, including for malformed JSON', async () => {
    await start();
    const r = await api('POST', '/api/tournament', { name: '', courtCount: 99 });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: { code: 'VALIDATION' } });
    const bad = await app.fastify.inject({
      method: 'POST',
      url: '/api/tournament',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });
});

describe('players', () => {
  it('detects duplicates by name and dojo, and allows an explicit override', async () => {
    await start();
    await setup();
    const dup = await api('POST', '/api/players', { name: '  ana  REYES', dojo: 'metro ken' });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({
      error: { code: 'DUPLICATE_PLAYER', existing: { name: 'Ana Reyes' } },
    });
    // Same name at another dojo is a different person.
    await ok('POST', '/api/players', { name: 'Ana Reyes', dojo: 'Cebu Kendo' });
    await ok('POST', '/api/players', {
      name: 'Ana Reyes',
      dojo: 'Metro Ken',
      allowDuplicate: true,
    });
    expect(
      (await ok<PlayerDto[]>('GET', '/api/players')).filter((p) => p.name === 'Ana Reyes'),
    ).toHaveLength(3);
  });

  it('edits a player and refuses to delete one who is in a match', async () => {
    await start();
    const { div, ps } = await setup();
    const edited = await ok<PlayerDto>('PUT', `/api/players/${ps[0]!.id}`, {
      name: 'Ana Reyes-Santos',
      dojo: 'Metro Ken',
      rank: '3 dan',
    });
    expect(edited).toMatchObject({ name: 'Ana Reyes-Santos', rank: '3 dan', notes: null });

    await ok('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[0]!.id,
      whitePlayerId: ps[1]!.id,
    });
    const blocked = await api('DELETE', `/api/players/${ps[0]!.id}`);
    expect(blocked.body).toMatchObject({ error: { code: 'PLAYER_IN_MATCHES' } });
    await ok('DELETE', `/api/players/${ps[5]!.id}`);
    const list = await ok<PlayerDto[]>('GET', '/api/players');
    expect(list.find((p) => p.id === ps[0]!.id)?.matchCount).toBe(1);
    expect(list.find((p) => p.id === ps[5]!.id)).toBeUndefined();
  });
});

describe('matches and court queues', () => {
  it('numbers matches and queues them in order with the head on deck', async () => {
    await start();
    const { div, ps, court } = await setup();
    const m1 = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[0]!.id,
      whitePlayerId: ps[1]!.id,
      courtId: court(2),
    });
    const m2 = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[2]!.id,
      whitePlayerId: ps[3]!.id,
      courtId: court(2),
    });
    const unassigned = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[4]!.id,
      whitePlayerId: ps[5]!.id,
    });
    expect([m1.matchNumber, m2.matchNumber, unassigned.matchNumber]).toEqual([1, 2, 3]);
    expect(m1).toMatchObject({
      courtNumber: 2,
      divisionName: 'Men Open',
      red: { name: 'Ana Reyes' },
    });
    expect(unassigned).toMatchObject({ courtId: null, queuePosition: null });

    const q = await queueOf(2);
    expect(q.map((m) => [m.id, m.status])).toEqual([
      [m1.id, 'on_deck'],
      [m2.id, 'scheduled'],
    ]);
  });

  it('reorders a queue, rejecting a stale order', async () => {
    await start();
    const { div, ps, court } = await setup();
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      const m = await ok<AdminMatchDto>('POST', '/api/matches', {
        divisionId: div.id,
        redPlayerId: ps[i * 2]!.id,
        whitePlayerId: ps[i * 2 + 1]!.id,
        courtId: court(1),
      });
      ids.push(m.id);
    }
    await ok('PUT', `/api/courts/${court(1)}/queue`, { matchIds: [ids[2], ids[0], ids[1]] });
    const q = await queueOf(1);
    expect(q.map((m) => m.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(q[0]!.status).toBe('on_deck');

    const stale = await api('PUT', `/api/courts/${court(1)}/queue`, { matchIds: [ids[0], ids[1]] });
    expect(stale.body).toMatchObject({ error: { code: 'QUEUE_CHANGED' } });
  });

  it('moves a match between courts and renumbers both queues', async () => {
    await start();
    const { div, ps, court } = await setup();
    const a = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[0]!.id,
      whitePlayerId: ps[1]!.id,
      courtId: court(1),
    });
    const b = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[2]!.id,
      whitePlayerId: ps[3]!.id,
      courtId: court(1),
    });
    const moved = await ok<AdminMatchDto>('POST', `/api/matches/${a.id}/court`, {
      courtId: court(3),
    });
    expect(moved).toMatchObject({ courtNumber: 3, queuePosition: 0, status: 'on_deck' });
    expect((await queueOf(1)).map((m) => [m.id, m.status])).toEqual([[b.id, 'on_deck']]);
    const unassigned = await ok<AdminMatchDto>('POST', `/api/matches/${b.id}/court`, {
      courtId: null,
    });
    expect(unassigned).toMatchObject({ courtId: null, status: 'scheduled' });
    expect(await queueOf(1)).toEqual([]);
  });

  it('lets an operator load the next match, then protects it from admin changes', async () => {
    await start();
    const { div, ps, court } = await setup();
    const first = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[0]!.id,
      whitePlayerId: ps[1]!.id,
      courtId: court(1),
    });
    const second = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[2]!.id,
      whitePlayerId: ps[3]!.id,
      courtId: court(1),
    });

    const op: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(op);
    const joined = await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    expect(joined.ok && joined.data.queue.map((m) => m.id)).toEqual([first.id, second.id]);
    expect(
      await op.emitWithAck('match:load', { matchId: first.id, clientCmdId: 'load-cmd-0001' }),
    ).toMatchObject({
      ok: true,
    });

    const b = (await board()).find((x) => x.court.number === 1)!;
    expect(b.current).toMatchObject({ match: { id: first.id }, progress: 'ready' });
    expect(b.queue.map((m) => [m.id, m.status])).toEqual([[second.id, 'on_deck']]);
    // The loaded match uses its division's rules.
    const snap = await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    expect(snap.ok && snap.data.current?.state.rules.matchTimeMs).toBe(180_000);

    expect((await api('DELETE', `/api/matches/${first.id}`)).body).toMatchObject({
      error: { code: 'MATCH_STARTED' },
    });
    expect(
      (await api('POST', `/api/matches/${first.id}/court`, { courtId: court(2) })).body,
    ).toMatchObject({
      error: { code: 'MATCH_STARTED' },
    });
    await ok('DELETE', `/api/matches/${second.id}`);
    expect(await queueOf(1)).toEqual([]);
  });

  it('pushes queue changes to court screens and nudges admin screens', async () => {
    await start();
    const { div, ps, court } = await setup();
    const display: Client = connect(url, { transports: ['websocket'], reconnection: false });
    const admin: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(display, admin);
    await display.emitWithAck('court:join', { courtNumber: 3, role: 'display' });
    expect(await admin.emitWithAck('admin:join', { pin: null })).toEqual({
      ok: true,
      data: undefined,
    });

    const gotState = new Promise((resolve) => display.once('court:state', resolve));
    const gotNudge = new Promise((resolve) => admin.once('admin:changed', () => resolve(true)));
    await ok('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: ps[0]!.id,
      whitePlayerId: ps[1]!.id,
      courtId: court(3),
    });
    expect(await gotState).toMatchObject({ queue: [{ red: { name: 'Ana Reyes' } }] });
    expect(await gotNudge).toBe(true);
  });

  it('tells court screens to rejoin when the courts change', async () => {
    await start();
    await setup();
    const display: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(display);
    await display.emitWithAck('court:join', { courtNumber: 1, role: 'display' });
    const rejoin = new Promise((resolve) => display.once('court:rejoin', () => resolve(true)));
    await ok('POST', '/api/tournament', { name: 'Day 2', courtCount: 2 });
    expect(await rejoin).toBe(true);
  });
});

describe('admin PIN', () => {
  it('protects changes but leaves reads open', async () => {
    await start('4321');
    expect((await api('POST', '/api/tournament', { name: 'X' })).status).toBe(401);
    expect(
      (await api('POST', '/api/tournament', { name: 'X' }, { [PIN_HEADER]: '0000' })).status,
    ).toBe(401);
    const created = await api<TournamentDto>(
      'POST',
      '/api/tournament',
      { name: 'X' },
      { [PIN_HEADER]: '4321' },
    );
    expect(created.status).toBe(200);
    const t = await ok<TournamentDto>('GET', '/api/tournament');
    expect(t.pinRequired).toBe(true);

    const s: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(s);
    expect(await s.emitWithAck('admin:join', { pin: 'nope' })).toMatchObject({
      error: { code: 'BAD_PIN' },
    });
    expect(await s.emitWithAck('admin:join', { pin: '4321' })).toMatchObject({ ok: true });
  });
});

describe('team divisions', () => {
  const roster = [
    'Team\tSenpo\tJiho\tChuken\tFukusho\tTaisho',
    '1\tChi Señires (1st Kyu)\tPatricia Talavera (1st Dan)\tKurt Alvarez (2nd Dan)\tElvin R Villarama (3rd Dan)\tAndre Brillantes (5th Dan)',
    '8\tPatrick Soriano (5th Kyu)\tVincent Adao (1st Kyu)\t\tTimo (4th Dan)\tIan Earl Navarro (4th Dan)',
  ].join('\n');

  async function teamDivision() {
    await ok('POST', '/api/tournament', { name: 'Inter-club shiai' });
    return ok<DivisionDto>('POST', '/api/divisions', {
      name: 'Open Mixed Team',
      format: 'team',
      rules: { matchTimeMs: 180_000, enchoEnabled: false },
    });
  }

  it('creates teams and players from a pasted roster, then updates them on a second paste', async () => {
    await start();
    const div = await teamDivision();
    expect(div.format).toBe('team');
    // An existing player of the same name is reused rather than duplicated.
    const kurt = await ok<PlayerDto>('POST', '/api/players', {
      name: 'Kurt Alvarez',
      dojo: 'Metro Ken',
    });

    const preview = await ok<TeamRosterPreviewDto>('POST', '/api/teams/roster/preview', {
      divisionId: div.id,
      text: roster,
      numberPrefix: 'Mixed Team',
    });
    expect(preview.teams.map((t) => [t.name, t.status])).toEqual([
      ['Mixed Team 1', 'new'],
      ['Mixed Team 8', 'new'],
    ]);
    expect(await ok<TeamDto[]>('GET', '/api/teams')).toEqual([]); // preview changes nothing

    const result = await ok<TeamRosterResultDto>('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: roster,
      numberPrefix: 'Mixed Team',
    });
    expect(result).toEqual({ teamsCreated: 2, teamsUpdated: 0, playersCreated: 8 });

    const teams = await ok<TeamDto[]>('GET', '/api/teams');
    expect(teams.map((t) => t.name)).toEqual(['Mixed Team 1', 'Mixed Team 8']);
    expect(teams[0]!.members.map((m) => [m.position, m.name, m.rank])).toEqual([
      [0, 'Chi Señires', '1st Kyu'],
      [1, 'Patricia Talavera', '1st Dan'],
      [2, 'Kurt Alvarez', '2nd Dan'],
      [3, 'Elvin R Villarama', '3rd Dan'],
      [4, 'Andre Brillantes', '5th Dan'],
    ]);
    expect(teams[0]!.members[2]!.playerId).toBe(kurt.id);
    // Team 8 has no chuken: four members, taisho still at position 4.
    expect(teams[1]!.members.map((m) => m.position)).toEqual([0, 1, 3, 4]);
    expect((await ok<DivisionDto[]>('GET', '/api/divisions'))[0]!.entryCount).toBe(2);

    // Second paste: Team 8's fukusho changes; the roster is replaced, not appended.
    const changed = roster.replace('Timo (4th Dan)', 'Lorenz Duka (4th Dan)');
    const again = await ok<TeamRosterResultDto>('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: changed,
      numberPrefix: 'Mixed Team',
    });
    expect(again).toEqual({ teamsCreated: 0, teamsUpdated: 2, playersCreated: 1 });
    const team8 = (await ok<TeamDto[]>('GET', '/api/teams'))[1]!;
    expect(team8.members.map((m) => m.name)).toEqual([
      'Patrick Soriano',
      'Vincent Adao',
      'Lorenz Duka',
      'Ian Earl Navarro',
    ]);
  });

  it('keeps dojo and rank from a one-player-per-row roster', async () => {
    await start();
    const div = await teamDivision();
    // Ana was registered without a dojo and takes the roster's; Ben at Cebu is someone else.
    const ana = await ok<PlayerDto>('POST', '/api/players', { name: 'Ana', dojo: '' });
    const benCebu = await ok<PlayerDto>('POST', '/api/players', { name: 'Ben', dojo: 'Cebu' });

    const result = await ok<TeamRosterResultDto>('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: 'Team\tPosition\tName\tDojo\tRank\n1\tTaisho\tBen\tMetro Ken\t3rd Dan\n1\tSenpo\tAna\tMetro Ken\t1st Kyu',
    });
    expect(result).toEqual({ teamsCreated: 1, teamsUpdated: 0, playersCreated: 1 });

    const [team] = await ok<TeamDto[]>('GET', '/api/teams');
    expect(team!.members.map((m) => [m.position, m.name, m.rank])).toEqual([
      [0, 'Ana', '1st Kyu'],
      [4, 'Ben', '3rd Dan'],
    ]);
    expect(team!.members[0]!.playerId).toBe(ana.id);
    const players = await ok<PlayerDto[]>('GET', '/api/players');
    expect(players.map((p) => [p.name, p.dojo, p.rank]).sort()).toEqual([
      ['Ana', 'Metro Ken', '1st Kyu'],
      ['Ben', 'Cebu', null],
      ['Ben', 'Metro Ken', '3rd Dan'],
    ]);
    expect(team!.members[1]!.playerId).not.toBe(benCebu.id);
  });

  it('seeds and generates a bracket of team matches', async () => {
    await start();
    const div = await teamDivision();
    const add = (name: string) =>
      ok<PlayerDto>('POST', '/api/players', { name, dojo: 'Metro Ken' });
    const team = async (name: string, ...members: string[]) => {
      const ids: number[] = [];
      for (const m of members) ids.push((await add(m)).id);
      return ok<TeamDto>('POST', '/api/teams', { divisionId: div.id, name, playerIds: ids });
    };
    const a = await team('Alpha', 'A1', 'A2');
    const b = await team('Bravo', 'B1');
    const c = await team('Charlie', 'C1');

    const entries = await ok<EntryDto[]>('GET', `/api/divisions/${div.id}/entries`);
    expect(entries.map((e) => [e.name, e.playerId, e.dojo])).toEqual([
      ['Alpha', null, 'A1, A2'],
      ['Bravo', null, 'B1'],
      ['Charlie', null, 'C1'],
    ]);

    // Alpha is seed 1, so it gets the bye.
    await ok('PUT', `/api/divisions/${div.id}/seeds`, {
      seeds: [{ entryId: a.id, seed: 1 }],
    });
    const bracket = await ok<BracketDto>('POST', `/api/divisions/${div.id}/bracket`, {
      mode: 'manual',
    });
    expect(bracket.size).toBe(4);
    expect(bracket.entriesChanged).toBe(false);
    const [semis, final] = bracket.rounds;
    const bye = semis!.matches.find((m) => m.resultType === 'bye')!;
    const real = semis!.matches.find((m) => m.resultType !== 'bye')!;
    expect(bye.red?.name).toBe('Alpha');
    expect([real.red?.teamId, real.white?.teamId].sort()).toEqual([b.id, c.id].sort());
    expect(real.format).toBe('team');
    // The bye winner already waits in the final, with their roster as the line-up.
    const fin = final!.matches[0]!;
    expect(fin.red?.teamId).toBe(a.id);
    expect(fin.lineup?.red.map((p) => p?.name ?? null)).toEqual(['A1', 'A2', null, null, null]);

    // A team added later shows the bracket is out of date.
    await team('Delta', 'D1');
    const after = await ok<BracketDto>('GET', `/api/divisions/${div.id}/bracket`);
    expect(after.entriesChanged).toBe(true);
  });

  it('builds a team from picked players and edits it', async () => {
    await start();
    const div = await teamDivision();
    const add = (name: string) =>
      ok<PlayerDto>('POST', '/api/players', { name, dojo: 'Metro Ken' });
    const [a, b, c] = [await add('Ana'), await add('Ben'), await add('Cora')];

    const team = await ok<TeamDto>('POST', '/api/teams', {
      divisionId: div.id,
      name: 'Metro Ken A',
      playerIds: [b.id, a.id],
    });
    expect(team.members.map((m) => [m.position, m.name])).toEqual([
      [0, 'Ben'],
      [1, 'Ana'],
    ]);

    // Names are unique within the division.
    const dup = await api('POST', '/api/teams', {
      divisionId: div.id,
      name: 'metro ken a',
      playerIds: [c.id],
    });
    expect(dup.body).toMatchObject({ ok: false, error: { code: 'TEAM_EXISTS' } });

    // Editing renames the team and replaces its line-up.
    const edited = await ok<TeamDto>('POST', '/api/teams', {
      divisionId: div.id,
      teamId: team.id,
      name: 'Metro Ken Red',
      playerIds: [c.id, a.id, b.id],
    });
    expect(edited.id).toBe(team.id);
    expect(edited.name).toBe('Metro Ken Red');
    expect(edited.members.map((m) => m.name)).toEqual(['Cora', 'Ana', 'Ben']);
    expect(await ok<TeamDto[]>('GET', '/api/teams')).toHaveLength(1);

    // Removing a player leaves their position empty; the others keep theirs.
    const gap = await ok<TeamDto>('POST', '/api/teams', {
      divisionId: div.id,
      teamId: team.id,
      name: 'Metro Ken Red',
      playerIds: [c.id, null, b.id],
    });
    expect(gap.members.map((m) => [m.position, m.name])).toEqual([
      [0, 'Cora'],
      [2, 'Ben'],
    ]);

    // Bad picks are refused: none at all, the same player twice, too many, or an unknown player.
    for (const playerIds of [
      [null, null],
      [a.id, null, a.id],
      [a.id, a.id],
      [a.id, b.id, c.id, a.id + 100, b.id + 100, 999],
      [999],
    ]) {
      const bad = await api('POST', '/api/teams', { divisionId: div.id, name: 'X', playerIds });
      expect(bad.body.ok).toBe(false);
    }
  });

  it('protects team members and keeps individual-only features out of team divisions', async () => {
    await start();
    const div = await teamDivision();
    await ok('POST', '/api/teams/roster/commit', { divisionId: div.id, text: roster });
    const players = await ok<PlayerDto[]>('GET', '/api/players');
    const chi = players.find((p) => p.name === 'Chi Señires')!;

    const del = await api('DELETE', `/api/players/${chi.id}`);
    expect(del.body).toMatchObject({ ok: false, error: { code: 'PLAYER_IN_TEAM' } });

    const entries = await api('POST', `/api/divisions/${div.id}/entries`, { playerIds: [chi.id] });
    expect(entries.status).toBe(400);
    // Teams, not player entries, go into a team division's bracket.
    const bracket = await api('POST', `/api/divisions/${div.id}/bracket`, { mode: 'random' });
    expect(bracket.status).toBe(200);
    await ok('DELETE', `/api/divisions/${div.id}/bracket`);

    const switchFormat = await api('PUT', `/api/divisions/${div.id}`, {
      name: div.name,
      format: 'individual',
      rules: div.rules,
    });
    expect(switchFormat.body).toMatchObject({ ok: false, error: { code: 'DIVISION_IN_USE' } });

    // Pasting into an individual division is refused.
    const indiv = await ok<DivisionDto>('POST', '/api/divisions', { name: 'Kids', rules: {} });
    expect(indiv.format).toBe('individual');
    const wrong = await api('POST', '/api/teams/roster/commit', {
      divisionId: indiv.id,
      text: roster,
    });
    expect(wrong.status).toBe(400);

    const team = (await ok<TeamDto[]>('GET', '/api/teams'))[0]!;
    await ok('DELETE', `/api/teams/${team.id}`);
    expect(await ok<TeamDto[]>('GET', '/api/teams')).toHaveLength(1);
  });

  it('runs 3-person team divisions with senpo, chuken and taisho', async () => {
    await start();
    await ok('POST', '/api/tournament', { name: 'Inter-club shiai' });
    const div = await ok<DivisionDto>('POST', '/api/divisions', {
      name: 'Kids Team',
      format: 'team',
      teamSize: 3,
      rules: {},
    });
    expect(div.teamSize).toBe(3);
    await ok('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: 'Team,Senpo,Chuken,Taisho\nRed Dragons,Ana (1st Kyu),,Carl (4th Dan)',
    });
    const [team] = await ok<TeamDto[]>('GET', '/api/teams');
    expect(team!.members.map((m) => [m.position, m.name])).toEqual([
      [0, 'Ana'],
      [2, 'Carl'],
    ]);
    // A team size can't change under existing rosters.
    const resize = await api('PUT', `/api/divisions/${div.id}`, {
      name: div.name,
      format: 'team',
      teamSize: 5,
      rules: div.rules,
    });
    expect(resize.body).toMatchObject({ ok: false, error: { code: 'DIVISION_IN_USE' } });
    const bad = await api('POST', '/api/divisions', {
      name: 'X',
      format: 'team',
      teamSize: 4,
      rules: {},
    });
    expect(bad.status).toBe(400);
  });

  it('creates a team match from the rosters, edits its lineup and loads it on a court', async () => {
    await start();
    const div = await teamDivision();
    await ok('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: roster,
      numberPrefix: 'Mixed Team',
    });
    const [team1, team8] = await ok<TeamDto[]>('GET', '/api/teams');
    const t = await ok<TournamentDto>('GET', '/api/tournament');
    const court1 = t.courts[0]!.id;

    // Players are for individual divisions; a team division needs teams.
    const wrong = await api('POST', '/api/matches', {
      divisionId: div.id,
      redPlayerId: team1!.members[0]!.playerId,
      whitePlayerId: team8!.members[0]!.playerId,
    });
    expect(wrong.status).toBe(400);

    const m = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redTeamId: team1!.id,
      whiteTeamId: team8!.id,
      courtId: court1,
      label: 'Semifinal A',
      encho: { enchoEnabled: true, enchoTimeMs: 60_000 },
    });
    expect(m).toMatchObject({
      format: 'team',
      roundLabel: 'Semifinal A',
      red: { name: 'Mixed Team 1', teamId: team1!.id, playerId: null },
      white: { name: 'Mixed Team 8' },
      encho: { enchoEnabled: true, enchoTimeMs: 60_000 },
    });
    // The default lineup is the roster order; Team 8's empty chuken stays empty.
    expect(m.lineup!.red.map((x) => x?.name)).toEqual([
      'Chi Señires',
      'Patricia Talavera',
      'Kurt Alvarez',
      'Elvin R Villarama',
      'Andre Brillantes',
    ]);
    expect(m.lineup!.white[2]).toBeNull();

    // In its first match a team fights exactly as on its team sheet: no swaps, no
    // substitutes and no emptied positions.
    const sub = await ok<PlayerDto>('POST', '/api/players', {
      name: 'Koki Tomokiyo',
      rank: '2nd Dan',
    });
    const ids = (l: typeof m.lineup, side: 'red' | 'white') =>
      l![side].map((x) => x?.playerId ?? null);
    const red = ids(m.lineup, 'red');
    const white = ids(m.lineup, 'white');
    const dup = await api('PUT', `/api/matches/${m.id}/lineup`, {
      red,
      white: [...white.slice(0, 4), red[0]],
    });
    expect(dup.status).toBe(400);
    const short = await api('PUT', `/api/matches/${m.id}/lineup`, { red: red.slice(0, 3), white });
    expect(short.status).toBe(400);
    for (const lineup of [
      { red: [red[2], red[1], red[0], red[3], red[4]], white },
      { red, white: [...white.slice(0, 2), sub.id, ...white.slice(3)] },
      { red: [red[0], null, ...red.slice(2)], white },
    ]) {
      const res = await api('PUT', `/api/matches/${m.id}/lineup`, lineup);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: { message: expect.stringContaining('team sheet') } });
    }
    expect((await ok<MatchLogDto>('GET', `/api/matches/${m.id}/log`)).events).toEqual([]);

    const op: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(op);
    await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    expect(
      await op.emitWithAck('match:load', { matchId: m.id, clientCmdId: 'load-team-0001' }),
    ).toMatchObject({ ok: true });
    const snap = await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    const state = snap.ok ? snap.data.current!.state : null;
    expect(state?.format).toBe('team');
    expect(state?.bouts).toHaveLength(5);
    // The match's own encho setting overrides the division's "no encho".
    expect(state?.rules).toMatchObject({
      enchoEnabled: true,
      enchoTimeMs: 60_000,
      matchTimeMs: 180_000,
    });
    expect(state?.lineup?.red[2]?.name).toBe('Kurt Alvarez');
    // Team 8's empty chuken is a fusensho for Team 1.
    expect(state?.bouts[2]?.result).toEqual({
      winner: 'red',
      resultType: 'forfeit',
      reason: 'Fusensho',
    });

    // Once loaded, the lineup can only be corrected, with a reason, even in a team's first
    // match: e.g. a substitute fought senpo but was never entered.
    const fixed = {
      red: [sub.id, ...red.slice(1)],
      white: [...white.slice(0, 2), red[0]!, ...white.slice(3)],
    };
    const noReason = await api('PUT', `/api/matches/${m.id}/lineup`, fixed);
    expect(noReason.body).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('reason') },
    });
    const corrected = await ok<AdminMatchDto>('PUT', `/api/matches/${m.id}/lineup`, {
      ...fixed,
      note: 'Changed on the day',
    });
    expect(corrected.lineup!.red[0]?.name).toBe('Koki Tomokiyo');
    const after = await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    const now = after.ok ? after.data.current!.state : null;
    expect(now?.lineup?.red[0]?.name).toBe('Koki Tomokiyo');
    // A name in the empty chuken does not undo the fusensho it was played as.
    expect(now?.lineup?.white[2]?.name).toBe('Chi Señires');
    expect(now?.bouts[2]?.result).toMatchObject({ winner: 'red', resultType: 'forfeit' });
    const log = await ok<MatchLogDto>('GET', `/api/matches/${m.id}/log`);
    expect(log.events.at(-1)?.text).toBe(
      'Admin corrected who fought: Red (Mixed Team 1) senpo Koki Tomokiyo (was Chi Señires); White (Mixed Team 8) chuken Chi Señires (was empty) (Changed on the day)',
    );
    expect((await api('DELETE', `/api/teams/${team1!.id}`)).body).toMatchObject({
      error: { code: 'TEAM_IN_MATCHES' },
    });
  });

  it('sets up a team knockout before play and moves each winner on with its lineup', async () => {
    await start();
    const div = await teamDivision();
    await ok('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: [1, 2, 3, 4].map((n) => `${n}\tA${n}\tB${n}\tC${n}\tD${n}\tE${n}`).join('\n'),
    });
    const [t1, t2, t3, t4] = await ok<TeamDto[]>('GET', '/api/teams');
    const t = await ok<TournamentDto>('GET', '/api/tournament');
    const court1 = t.courts[0]!.id;
    const create = (body: object) =>
      ok<AdminMatchDto>('POST', '/api/matches', { divisionId: div.id, ...body });
    const e1 = await create({ redTeamId: t1!.id, whiteTeamId: t4!.id, label: 'Pool 1' });
    const e2 = await create({ redTeamId: t2!.id, whiteTeamId: t3!.id, label: 'Pool 2' });
    const final = await create({
      redFromMatchId: e1.id,
      whiteFromMatchId: e2.id,
      label: 'Final',
      courtId: court1,
    });
    expect(final).toMatchObject({
      red: null,
      white: null,
      from: { red: { id: e1.id }, white: { id: e2.id } },
    });
    // A winner can only go on to one match.
    const twice = await api('POST', '/api/matches', {
      divisionId: div.id,
      redFromMatchId: e1.id,
      whiteTeamId: t2!.id,
    });
    expect(twice.body).toMatchObject({ ok: false, error: { code: 'ALREADY_LINKED' } });

    // Queued, but not loadable until both teams are known.
    const op: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(op);
    await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    expect(
      await op.emitWithAck('match:load', { matchId: final.id, clientCmdId: 'load-final-0001' }),
    ).toMatchObject({ ok: false, error: { code: 'MATCH_NOT_READY' } });

    const result = (id: number, winner: 'red' | 'white') =>
      ok('PUT', `/api/matches/${id}/result`, { winner, reason: 'test' });
    const finalNow = async () =>
      (await ok<AdminMatchDto[]>('GET', '/api/matches')).find((m) => m.id === final.id)!;
    await result(e1.id, 'white');
    let f = await finalNow();
    expect(f.red?.teamId).toBe(t4!.id);
    expect(f.white).toBeNull();
    // Team 4 moves on with the lineup it fought with; the other side is still empty.
    expect(f.lineup!.red.map((x) => x?.name)).toEqual(['A4', 'B4', 'C4', 'D4', 'E4']);
    expect(f.lineup!.white.every((x) => x === null)).toBe(true);

    await result(e2.id, 'red');
    // A corrected result moves the new winner on while the next match is unplayed.
    await result(e1.id, 'red');
    f = await finalNow();
    expect([f.red?.teamId, f.white?.teamId]).toEqual([t1!.id, t2!.id]);
    expect(f.lineup!.red[0]?.name).toBe('A1');
    expect(f.lineup!.white[0]?.name).toBe('A2');
    expect(
      await op.emitWithAck('match:load', { matchId: final.id, clientCmdId: 'load-final-0002' }),
    ).toMatchObject({ ok: true });
    // Once the final has started, the earlier result can no longer change who is in it.
    const late = await api('PUT', `/api/matches/${e1.id}/result`, {
      winner: 'white',
      reason: 'test',
    });
    expect(late.body).toMatchObject({ ok: false, error: { code: 'MATCH_STARTED' } });
  });

  it('corrects who fought a finished match, and the lineup its winner carried on', async () => {
    await start();
    const div = await teamDivision();
    await ok('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: [1, 2, 3].map((n) => `${n}\tA${n}\tB${n}\tC${n}\tD${n}\tE${n}`).join('\n'),
    });
    const [t1, t2, t3] = await ok<TeamDto[]>('GET', '/api/teams');
    const t = await ok<TournamentDto>('GET', '/api/tournament');
    const create = (body: object) =>
      ok<AdminMatchDto>('POST', '/api/matches', { divisionId: div.id, ...body });
    const semi = await create({ redTeamId: t1!.id, whiteTeamId: t2!.id, courtId: t.courts[0]!.id });
    const final = await create({ redFromMatchId: semi.id, whiteTeamId: t3!.id });
    const op: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(op);
    await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    await op.emitWithAck('match:load', { matchId: semi.id, clientCmdId: 'load-semi-0001' });
    for (const technique of ['men', 'kote'] as const) {
      await op.emitWithAck('match:command', {
        type: 'score',
        side: 'red',
        technique,
        matchId: semi.id,
        clientCmdId: `semi-${technique}`,
      });
    }
    await ok('PUT', `/api/matches/${semi.id}/result`, { winner: 'red', reason: 'test' });

    // Team 1's senpo was really a substitute and its jiho and chuken swapped.
    const sub = await ok<PlayerDto>('POST', '/api/players', { name: 'Sub' });
    const ids = (side: 'red' | 'white') => semi.lineup![side].map((x) => x?.playerId ?? null);
    const [, b, c, d, e] = ids('red');
    await ok('PUT', `/api/matches/${semi.id}/lineup`, {
      red: [sub.id, c, b, d, e],
      white: ids('white'),
      note: 'Paper sheet',
    });
    const history = await ok<MatchHistoryDto[]>('GET', '/api/history');
    const played = history.find((m) => m.id === semi.id)!;
    expect(played.team!.bouts.map((x) => x.red?.name)).toEqual(['Sub', 'C1', 'B1', 'D1', 'E1']);
    // The points stay with the senpo bout.
    expect(played.team!.bouts[0]!.score.red).toEqual(['M', 'K']);
    expect(played.lineup!.red[0]?.name).toBe('Sub');
    const f = history.find((m) => m.id === final.id)!;
    expect(f.lineup!.red.map((x) => x?.name)).toEqual(['Sub', 'C1', 'B1', 'D1', 'E1']);
    const finalLog = await ok<MatchLogDto>('GET', `/api/matches/${final.id}/log`);
    expect(finalLog.events.at(-1)?.text).toContain(`Lineup of match ${semi.matchNumber} corrected`);
  });

  it('sends the semi-final losers to a fight for 3rd place set up before play', async () => {
    await start();
    const div = await teamDivision();
    await ok('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: [1, 2, 3, 4].map((n) => `${n}\tA${n}\tB${n}\tC${n}\tD${n}\tE${n}`).join('\n'),
    });
    const [t1, t2, t3, t4] = await ok<TeamDto[]>('GET', '/api/teams');
    const create = (body: object) =>
      ok<AdminMatchDto>('POST', '/api/matches', { divisionId: div.id, ...body });
    const s1 = await create({ redTeamId: t1!.id, whiteTeamId: t4!.id });
    const s2 = await create({ redTeamId: t2!.id, whiteTeamId: t3!.id });
    const third = await create({ redLoserOfMatchId: s1.id, whiteLoserOfMatchId: s2.id });
    const final = await create({ redFromMatchId: s1.id, whiteFromMatchId: s2.id });
    expect(third.from).toMatchObject({ red: { id: s1.id, loser: true }, white: { id: s2.id } });
    // A loser, like a winner, can only go on to one match.
    const twice = await api('POST', '/api/matches', {
      divisionId: div.id,
      redLoserOfMatchId: s1.id,
      whiteTeamId: t2!.id,
    });
    expect(twice.body).toMatchObject({ ok: false, error: { code: 'ALREADY_LINKED' } });

    const result = (id: number, winner: 'red' | 'white') =>
      ok('PUT', `/api/matches/${id}/result`, { winner, reason: 'test' });
    await result(s1.id, 'red');
    await result(s2.id, 'white');
    const now = async (id: number) =>
      (await ok<AdminMatchDto[]>('GET', '/api/matches')).find((m) => m.id === id)!;
    const th = await now(third.id);
    expect([th.red?.teamId, th.white?.teamId]).toEqual([t4!.id, t2!.id]);
    // Each loser brings its own lineup from the semi.
    expect(th.lineup!.red.map((x) => x?.name)).toEqual(['A4', 'B4', 'C4', 'D4', 'E4']);
    expect(th.lineup!.white[0]?.name).toBe('A2');
    const f = await now(final.id);
    expect([f.red?.teamId, f.white?.teamId]).toEqual([t1!.id, t3!.id]);

    // Once 3rd place has started, a semi result that would change who is in it is refused.
    const op: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(op);
    const t = await ok<TournamentDto>('GET', '/api/tournament');
    await ok('POST', `/api/matches/${third.id}/court`, { courtId: t.courts[0]!.id });
    await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    expect(
      await op.emitWithAck('match:load', { matchId: third.id, clientCmdId: 'load-third-0001' }),
    ).toMatchObject({ ok: true });
    const late = await api('PUT', `/api/matches/${s1.id}/result`, {
      winner: 'white',
      reason: 'test',
    });
    expect(late.body).toMatchObject({ ok: false, error: { code: 'MATCH_STARTED' } });
  });

  it('frees an earlier match when the match its winner goes to is deleted', async () => {
    await start();
    const div = await teamDivision();
    await ok('POST', '/api/teams/roster/commit', { divisionId: div.id, text: roster });
    const [a, b] = await ok<TeamDto[]>('GET', '/api/teams');
    const e = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redTeamId: a!.id,
      whiteTeamId: b!.id,
    });
    const next = await ok<AdminMatchDto>('POST', '/api/matches', {
      divisionId: div.id,
      redFromMatchId: e.id,
      whiteTeamId: b!.id,
    });
    await ok('DELETE', `/api/matches/${next.id}`);
    const after = (await ok<AdminMatchDto[]>('GET', '/api/matches')).find((m) => m.id === e.id);
    expect(after?.nextMatchId).toBeNull();
  });

  it('creates a pool of every pairing, allows a drawn match and reports the tally', async () => {
    await start();
    await ok('POST', '/api/tournament', { name: 'Inter-club shiai' });
    const div = await ok<DivisionDto>('POST', '/api/divisions', {
      name: 'Pool teams',
      format: 'team',
      teamSize: 3,
      rules: { matchTimeMs: 180_000, enchoEnabled: false },
    });
    await ok('POST', '/api/teams/roster/commit', {
      divisionId: div.id,
      text: ['North\tAna\tBen\tCai', 'East\tDan\tEva\tFin', 'West\tGil\tHal\tIvy'].join('\n'),
    });
    const teams = await ok<TeamDto[]>('GET', '/api/teams');
    const t = await ok<TournamentDto>('GET', '/api/tournament');
    const court1 = t.courts[0]!.id;
    const teamIds = teams.map((x) => x.id);

    const two = await api('POST', '/api/pools', {
      divisionId: div.id,
      name: 'A',
      teamIds: teamIds.slice(0, 2),
    });
    expect(two.status).toBe(400);
    const pool = await ok<AdminMatchDto[]>('POST', '/api/pools', {
      divisionId: div.id,
      name: 'Pool A',
      teamIds,
      courtId: court1,
    });
    expect(pool).toHaveLength(3);
    const pairs = pool.map((m) => [m.red!.teamId, m.white!.teamId].sort().join('-'));
    expect(new Set(pairs).size).toBe(3);
    expect(pool.every((m) => m.pool === 'Pool A' && m.roundLabel === 'Pool A')).toBe(true);
    // Queued on the court in the order they were created.
    expect((await queueOf(1)).map((m) => m.id)).toEqual(pool.map((m) => m.id));
    const again = await api('POST', '/api/pools', { divisionId: div.id, name: 'Pool A', teamIds });
    expect(again.status).toBe(409);

    // Every bout ends at time with no points: hikiwake, so the pool match is drawn.
    const first = pool[0]!;
    const op: Client = connect(url, { transports: ['websocket'], reconnection: false });
    clients.push(op);
    await op.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    expect(
      await op.emitWithAck('match:load', { matchId: first.id, clientCmdId: 'load-pool-0001' }),
    ).toMatchObject({ ok: true });
    for (let bout = 0; bout < 3; bout++) {
      for (const cmd of [
        { type: 'setTime', ms: 0 },
        { type: 'completeBout', draw: true },
      ] as const) {
        expect(
          await op.emitWithAck('match:command', {
            ...cmd,
            matchId: first.id,
            clientCmdId: `pool-${bout}-${cmd.type}`,
          }),
        ).toMatchObject({ ok: true });
      }
    }
    expect(
      await op.emitWithAck('match:command', {
        type: 'completeMatch',
        matchId: first.id,
        clientCmdId: 'done-pool-0001',
      }),
    ).toMatchObject({ ok: true });
    const done = (await ok<AdminMatchDto[]>('GET', '/api/matches')).find((m) => m.id === first.id);
    expect(done).toMatchObject({
      status: 'completed',
      winnerSide: null,
      resultType: 'hikiwake',
      teamTally: { red: { wins: 0, ippon: 0 }, white: { wins: 0, ippon: 0 } },
    });

    // Both teams of the first match have now finished one, so their lineups may change:
    // swaps and substitutes. The third team has not, so it fights as on its team sheet.
    const finished = new Set([first.red!.teamId, first.white!.teamId]);
    const next = pool[1]!;
    const ids = (side: 'red' | 'white') => next.lineup![side].map((x) => x?.playerId ?? null);
    const reversed = (side: 'red' | 'white') => ids(side).slice().reverse();
    const [moved, kept] = finished.has(next.red!.teamId)
      ? (['red', 'white'] as const)
      : (['white', 'red'] as const);
    const sub = await ok<PlayerDto>('POST', '/api/players', { name: 'Jon Sub' });
    for (const lineup of [
      { [moved]: ids(moved), [kept]: reversed(kept) },
      { [moved]: ids(moved), [kept]: [sub.id, ...ids(kept).slice(1)] },
    ]) {
      expect((await api('PUT', `/api/matches/${next.id}/lineup`, lineup)).status).toBe(400);
    }
    const [a, , c] = reversed(moved);
    const swap = await ok<AdminMatchDto>('PUT', `/api/matches/${next.id}/lineup`, {
      [moved]: [a, sub.id, c],
      [kept]: ids(kept),
      note: 'Team asked to reverse its order',
    });
    expect(swap.lineup![moved].map((x) => x?.playerId)).toEqual([a, sub.id, c]);
    const log = await ok<MatchLogDto>('GET', `/api/matches/${next.id}/log`);
    expect(log.events.map((e) => e.text)).toEqual([
      expect.stringMatching(
        /^Admin changed the lineup: (Red|White) \(\w+\) senpo, chuken, taisho \(Team asked to reverse its order\)$/,
      ),
    ]);

    // A new team sheet reaches every match not yet on a court, except a lineup set for
    // that match after the team's first one. Played and returned matches keep theirs.
    const names = async (id: number) => {
      const m = (await ok<AdminMatchDto[]>('GET', '/api/matches')).find((x) => x.id === id)!;
      return [m.red!.teamId, m.white!.teamId].map(
        (teamId, i) =>
          `${teams.find((x) => x.id === teamId)!.name}:` +
          m.lineup![i === 0 ? 'red' : 'white'].map((p) => p?.name ?? '-').join(','),
      );
    };
    const paste = (middle: string[]) =>
      ok('POST', '/api/teams/roster/commit', {
        divisionId: div.id,
        text: [
          `North\tAna\t${middle[0]}\tCai`,
          `East\tDan\t${middle[1]}\tFin`,
          `West\tGil\t${middle[2]}\tIvy`,
        ].join('\n'),
      });
    const firstBefore = await names(first.id);
    const nextBefore = await names(next.id);
    await paste(['Kim', 'Lou', 'Max']);
    const sheet = { North: 'Ana,Kim,Cai', East: 'Dan,Lou,Fin', West: 'Gil,Max,Ivy' };
    const onSheet = (line: string) => Object.entries(sheet).some(([t, l]) => line === `${t}:${l}`);
    expect(await names(first.id)).toEqual(firstBefore);
    const nextNow = await names(next.id);
    const movedAt = moved === 'red' ? 0 : 1;
    expect(nextNow[movedAt]).toBe(nextBefore[movedAt]);
    expect(onSheet(nextNow[1 - movedAt]!)).toBe(true);
    expect((await names(pool[2]!.id)).every(onSheet)).toBe(true);
    const nextLog = await ok<MatchLogDto>('GET', `/api/matches/${next.id}/log`);
    expect(nextLog.events.at(-1)?.text).toMatch(/\(Team sheet changed\)$/);

    expect(
      await op.emitWithAck('match:load', { matchId: pool[2]!.id, clientCmdId: 'load-pool-0002' }),
    ).toMatchObject({ ok: true });
    await ok('POST', `/api/matches/${pool[2]!.id}/return-to-queue`, { reason: 'Wrong match' });
    const returned = await names(pool[2]!.id);
    await paste(['Ned', 'Oli', 'Pia']);
    expect(await names(pool[2]!.id)).toEqual(returned);
    expect((await names(next.id))[1 - movedAt]).toMatch(/:\w+,(Ned|Oli|Pia),\w+$/);
  });
});
