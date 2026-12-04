import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import type {
  AdminMatchDto,
  BracketDto,
  DivisionDto,
  EntryDto,
  ImportPreview,
  ImportResultDto,
  PlayerDto,
  Side,
  TournamentDto,
} from '@kendo/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../app.js';
import { matchEvents } from '../db/schema.js';

let dir: string;
let app: App;
let cmd = 0;
const cmdId = () => `bracket-test-${++cmd}`;

beforeEach(async () => {
  dir = mkdtempSync(joinPath(tmpdir(), 'kendo-bracket-'));
  app = await createApp({ dbPath: joinPath(dir, 'b.db') });
});

afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

type Body<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  const r = await app.fastify.inject({
    method,
    url,
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  return { status: r.statusCode, body: r.json() as Body<T> };
}

async function ok<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<T> {
  const r = await call<T>(method, url, payload);
  if (!r.body.ok) throw new Error(`${method} ${url}: ${r.body.error.code} ${r.body.error.message}`);
  return r.body.data;
}

async function errorCode(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
) {
  const r = await call(method, url, payload);
  return r.body.ok ? 'OK' : r.body.error.code;
}

const CSV = [
  'Name,Club,Division',
  'Ana Reyes,Metro Ken,Open',
  'Ben Cruz,Metro Ken,Open',
  'Carl Lim,Metro Ken,Open',
  'Dina Sy,Metro Ken,Open',
  'Eli Go,Metro Ken,Open',
  'Fe Tan,Metro Ken,',
  'ben  cruz,METRO KEN,Juniors',
  ',Metro Ken,Open',
].join('\n');

async function tournamentWithImport() {
  const t = await ok<TournamentDto>('POST', '/api/tournament', { name: 'Cup' });
  await ok('POST', '/api/players/import/commit', { csv: CSV });
  const divisions = await ok<DivisionDto[]>('GET', '/api/divisions');
  const open = divisions.find((d) => d.name === 'Open')!;
  return { t, open, court: (n: number) => t.courts.find((c) => c.number === n)!.id };
}

/** Load a match on a court and have `winner` score two men. */
function playMatch(courtId: number, matchId: number, winner: Side) {
  const s = app.matches;
  const step = (res: { ok: boolean; error?: { message: string } }) => {
    if (!res.ok) throw new Error(res.error?.message);
  };
  step(s.loadMatch(courtId, matchId, cmdId()));
  for (let i = 0; i < 2; i++) {
    step(
      s.execute(courtId, {
        type: 'score',
        side: winner,
        technique: 'men',
        matchId,
        clientCmdId: cmdId(),
      }),
    );
  }
  step(s.execute(courtId, { type: 'completeMatch', matchId, clientCmdId: cmdId() }));
}

const findMatch = (b: BracketDto, round: number, slot: number) =>
  b.rounds[round - 1]!.matches.find((m) => m.slot === slot)!;

describe('CSV import', () => {
  it('previews without changing anything, then imports with entries and new divisions', async () => {
    await ok('POST', '/api/tournament', { name: 'Cup' });
    await ok('POST', '/api/divisions', { name: 'Juniors', rules: {} });
    const feTan = await ok<PlayerDto>('POST', '/api/players', {
      name: 'Fe Tan',
      dojo: 'Metro Ken',
    });

    const preview = await ok<ImportPreview>('POST', '/api/players/import/preview', { csv: CSV });
    expect(preview.counts).toEqual({ new: 5, existing: 1, repeat: 1, invalid: 1 });
    expect(preview.newDivisions).toEqual(['Open']);
    expect(await ok<PlayerDto[]>('GET', '/api/players')).toHaveLength(1);

    const result = await ok<ImportResultDto>('POST', '/api/players/import/commit', { csv: CSV });
    expect(result).toEqual({
      created: 5,
      enrolled: 6,
      skipped: 3,
      divisionsCreated: 1,
      ranksUpdated: 0,
    });

    const divisions = await ok<DivisionDto[]>('GET', '/api/divisions');
    expect(divisions.map((d) => [d.name, d.entryCount])).toEqual([
      ['Juniors', 1],
      ['Open', 5],
    ]);
    // Importing the same file again creates nobody and enrols nobody twice.
    expect(await ok<ImportResultDto>('POST', '/api/players/import/commit', { csv: CSV })).toEqual({
      created: 0,
      enrolled: 0,
      skipped: 8,
      divisionsCreated: 0,
      ranksUpdated: 0,
    });

    // A rank in a later file updates registered players; a blank rank keeps theirs.
    await ok('PUT', `/api/players/${feTan.id}`, {
      name: 'Fe Tan',
      dojo: 'Metro Ken',
      rank: '1st Kyu',
    });
    const reranked =
      'name,club,rank\nFe Tan,Metro Ken,1st Dan\nAna Reyes,Metro Ken,2nd Dan\nBen Cruz,Metro Ken,';
    const rerankPreview = await ok<ImportPreview>('POST', '/api/players/import/preview', {
      csv: reranked,
    });
    expect(rerankPreview.rows.map((r) => [r.name, r.updatesRank, r.message])).toEqual([
      ['Fe Tan', true, 'Already registered; rank 1st Kyu → 1st Dan'],
      ['Ana Reyes', true, 'Already registered; rank set to 2nd Dan'],
      ['Ben Cruz', false, 'Already registered'],
    ]);
    expect(
      await ok<ImportResultDto>('POST', '/api/players/import/commit', { csv: reranked }),
    ).toEqual({ created: 0, enrolled: 0, skipped: 1, divisionsCreated: 0, ranksUpdated: 2 });
    const ranks = (await ok<PlayerDto[]>('GET', '/api/players')).map((p) => [p.name, p.rank]);
    expect(ranks).toEqual(
      expect.arrayContaining([
        ['Fe Tan', '1st Dan'],
        ['Ana Reyes', '2nd Dan'],
        ['Ben Cruz', null],
      ]),
    );
  });

  it('rejects empty files', async () => {
    await ok('POST', '/api/tournament', { name: 'Cup' });
    expect(await errorCode('POST', '/api/players/import/preview', { csv: 'name,dojo\n' })).toBe(
      'VALIDATION',
    );
  });
});

describe('entrants and seeds', () => {
  it('adds, seeds and removes entrants', async () => {
    const { open } = await tournamentWithImport();
    const fe = (await ok<PlayerDto[]>('GET', '/api/players')).find((p) => p.name === 'Fe Tan')!;
    let entries = await ok<EntryDto[]>('POST', `/api/divisions/${open.id}/entries`, {
      playerIds: [fe.id, fe.id],
    });
    expect(entries).toHaveLength(6);

    const [a, b] = entries;
    entries = await ok<EntryDto[]>('PUT', `/api/divisions/${open.id}/seeds`, {
      seeds: [
        { entryId: a!.id, seed: 1 },
        { entryId: b!.id, seed: 2 },
      ],
    });
    expect(
      entries
        .filter((e) => e.seed !== null)
        .map((e) => e.seed)
        .sort(),
    ).toEqual([1, 2]);
    expect(
      await errorCode('PUT', `/api/divisions/${open.id}/seeds`, {
        seeds: [
          { entryId: a!.id, seed: 3 },
          { entryId: b!.id, seed: 3 },
        ],
      }),
    ).toBe('VALIDATION');
    expect(
      await errorCode('PUT', `/api/divisions/${open.id}/seeds`, {
        seeds: [{ entryId: a!.id, seed: 9 }],
      }),
    ).toBe('VALIDATION');

    const feEntry = entries.find((e) => e.playerId === fe.id)!;
    await ok('DELETE', `/api/divisions/${open.id}/entries/${feEntry.id}`);
    expect(await ok<EntryDto[]>('GET', `/api/divisions/${open.id}/entries`)).toHaveLength(5);
  });
});

describe('brackets', () => {
  async function seededBracket() {
    const ctx = await tournamentWithImport();
    const entries = await ok<EntryDto[]>('GET', `/api/divisions/${ctx.open.id}/entries`);
    // Seed alphabetically: Ana 1, Ben 2, Carl 3, Dina 4, Eli 5.
    await ok('PUT', `/api/divisions/${ctx.open.id}/seeds`, {
      seeds: entries.map((e, i) => ({ entryId: e.id, seed: i + 1 })),
    });
    const bracket = await ok<BracketDto>('POST', `/api/divisions/${ctx.open.id}/bracket`, {
      mode: 'manual',
    });
    return { ...ctx, bracket };
  }

  it('generates a seeded bracket with byes for the top seeds', async () => {
    const { bracket } = await seededBracket();
    expect(bracket.size).toBe(8);
    expect(bracket.rounds.map((r) => r.label)).toEqual(['Quarter-final', 'Semi-final', 'Final']);
    const r1 = bracket.rounds[0]!.matches;
    expect(r1.map((m) => [m.red?.name ?? null, m.white?.name ?? null, m.resultType])).toEqual([
      ['Ana Reyes', null, 'bye'],
      ['Dina Sy', 'Eli Go', null],
      ['Ben Cruz', null, 'bye'],
      ['Carl Lim', null, 'bye'],
    ]);
    // Bye winners wait in the semi-finals.
    expect(findMatch(bracket, 2, 0)).toMatchObject({ red: { name: 'Ana Reyes' }, white: null });
    expect(findMatch(bracket, 2, 1)).toMatchObject({
      red: { name: 'Ben Cruz' },
      white: { name: 'Carl Lim' },
    });
    expect(bracket).toMatchObject({ entriesChanged: false, started: false });

    // Only real matches are numbered and listed.
    const list = await ok<AdminMatchDto[]>('GET', '/api/matches');
    expect(list.map((m) => [m.matchNumber, m.roundLabel])).toEqual([
      [1, 'Quarter-final'],
      [2, 'Semi-final'],
      [3, 'Semi-final'],
      [4, 'Final'],
    ]);
  });

  it('advances winners through to the final', async () => {
    const { open, court, bracket } = await seededBracket();
    const qf = findMatch(bracket, 1, 1);
    const sf1 = findMatch(bracket, 2, 0);
    const sf2 = findMatch(bracket, 2, 1);
    const final = findMatch(bracket, 3, 0);

    // Not ready until the quarter-final is decided.
    await ok('POST', `/api/matches/${sf1.id}/court`, { courtId: court(1) });
    expect(app.matches.loadMatch(court(1), sf1.id, cmdId())).toMatchObject({
      ok: false,
      error: { code: 'MATCH_NOT_READY' },
    });

    await ok('POST', `/api/matches/${qf.id}/court`, { courtId: court(2) });
    playMatch(court(2), qf.id, 'white'); // Eli beats Dina
    let b = await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`);
    expect(findMatch(b, 2, 0)).toMatchObject({
      red: { name: 'Ana Reyes' },
      white: { name: 'Eli Go' },
    });

    playMatch(court(1), sf1.id, 'red'); // Ana
    await ok('POST', `/api/matches/${sf2.id}/court`, { courtId: court(2) });
    playMatch(court(2), sf2.id, 'white'); // Carl
    b = await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`);
    expect(findMatch(b, 3, 0)).toMatchObject({
      red: { name: 'Ana Reyes' },
      white: { name: 'Carl Lim' },
    });
    await ok('POST', `/api/matches/${final.id}/court`, { courtId: court(1) });
    playMatch(court(1), final.id, 'white');
    b = await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`);
    expect(findMatch(b, 3, 0)).toMatchObject({ status: 'completed', winnerSide: 'white' });
    expect(b.started).toBe(true);
  });

  it('can be regenerated or deleted only until a match is played', async () => {
    const { open, court } = await seededBracket();
    const again = await ok<BracketDto>('POST', `/api/divisions/${open.id}/bracket`, {
      mode: 'random',
    });
    expect(again.seedingMode).toBe('random');
    // The old matches are gone, so their numbers are reused without gaps.
    expect((await ok<AdminMatchDto[]>('GET', '/api/matches')).map((m) => m.matchNumber)).toEqual([
      1, 2, 3, 4,
    ]);

    const qf = again.rounds[0]!.matches.find((m) => m.resultType !== 'bye')!;
    await ok('POST', `/api/matches/${qf.id}/court`, { courtId: court(1) });
    playMatch(court(1), qf.id, 'red');
    expect(await errorCode('POST', `/api/divisions/${open.id}/bracket`, { mode: 'random' })).toBe(
      'BRACKET_STARTED',
    );
    expect(await errorCode('DELETE', `/api/divisions/${open.id}/bracket`)).toBe('BRACKET_STARTED');
  });

  it('protects bracket structure: entrants and matches stay until the bracket is deleted', async () => {
    const { open, bracket } = await seededBracket();
    const entries = await ok<EntryDto[]>('GET', `/api/divisions/${open.id}/entries`);
    expect(await errorCode('DELETE', `/api/divisions/${open.id}/entries/${entries[0]!.id}`)).toBe(
      'ENTRY_IN_MATCHES',
    );
    expect(await errorCode('DELETE', `/api/matches/${findMatch(bracket, 1, 1).id}`)).toBe(
      'IN_BRACKET',
    );

    await ok('DELETE', `/api/divisions/${open.id}/bracket`);
    expect(await ok('GET', `/api/divisions/${open.id}/bracket`)).toBeNull();
    await ok('DELETE', `/api/divisions/${open.id}/entries/${entries[0]!.id}`);
    const fresh = await ok<BracketDto>('POST', `/api/divisions/${open.id}/bracket`, {
      mode: 'manual',
    });
    expect(fresh.size).toBe(4);
  });

  it('flags entrants added after generation', async () => {
    const { open } = await seededBracket();
    const fe = (await ok<PlayerDto[]>('GET', '/api/players')).find((p) => p.name === 'Fe Tan')!;
    await ok('POST', `/api/divisions/${open.id}/entries`, { playerIds: [fe.id] });
    expect((await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`)).entriesChanged).toBe(
      true,
    );
  });
});

describe('admin match edits', () => {
  async function bracketCtx() {
    const ctx = await tournamentWithImport();
    const entries = await ok<EntryDto[]>('GET', `/api/divisions/${ctx.open.id}/entries`);
    await ok('PUT', `/api/divisions/${ctx.open.id}/seeds`, {
      seeds: entries.map((e, i) => ({ entryId: e.id, seed: i + 1 })),
    });
    const bracket = await ok<BracketDto>('POST', `/api/divisions/${ctx.open.id}/bracket`, {
      mode: 'manual',
    });
    return { ...ctx, bracket, entries };
  }

  it('corrects a result and re-routes the winner while the next match is unplayed', async () => {
    const { open, court, bracket } = await bracketCtx();
    const qf = findMatch(bracket, 1, 1);
    await ok('POST', `/api/matches/${qf.id}/court`, { courtId: court(1) });
    playMatch(court(1), qf.id, 'red'); // Dina wins
    let b = await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`);
    expect(findMatch(b, 2, 0).white?.name).toBe('Dina Sy');

    await ok('PUT', `/api/matches/${qf.id}/result`, { winner: 'white', reason: 'Scoring error' });
    b = await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`);
    expect(findMatch(b, 1, 1)).toMatchObject({ winnerSide: 'white', resultType: 'admin' });
    expect(findMatch(b, 2, 0).white?.name).toBe('Eli Go');

    // The correction is in the match's event log.
    const events = app.db.select().from(matchEvents).where(eq(matchEvents.matchId, qf.id)).all();
    expect(events.at(-1)).toMatchObject({ type: 'admin_edit' });
    expect(JSON.parse(events.at(-1)!.payloadJson)).toMatchObject({
      kind: 'set_result',
      outcome: { winner: 'white', reason: 'Scoring error' },
    });
  });

  it('refuses a correction that would change an already-played next match', async () => {
    const { court, bracket } = await bracketCtx();
    const qf = findMatch(bracket, 1, 1);
    const sf = findMatch(bracket, 2, 0);
    await ok('POST', `/api/matches/${qf.id}/court`, { courtId: court(1) });
    playMatch(court(1), qf.id, 'red');
    await ok('POST', `/api/matches/${sf.id}/court`, { courtId: court(1) });
    playMatch(court(1), sf.id, 'red');
    expect(
      await errorCode('PUT', `/api/matches/${qf.id}/result`, { winner: 'white', reason: 'x' }),
    ).toBe('MATCH_STARTED');
  });

  it('records a forfeit on a waiting match, removing it from the queue and advancing the winner', async () => {
    const { open, court, bracket } = await bracketCtx();
    const qf = findMatch(bracket, 1, 1);
    await ok('POST', `/api/matches/${qf.id}/court`, { courtId: court(3) });
    await ok('PUT', `/api/matches/${qf.id}/result`, {
      winner: 'red',
      reason: 'White did not show',
    });
    const board = await ok<{ court: { number: number }; queue: unknown[] }[]>(
      'GET',
      '/api/courts/board',
    );
    expect(board.find((x) => x.court.number === 3)!.queue).toEqual([]);
    const b = await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`);
    expect(findMatch(b, 2, 0).white?.name).toBe('Dina Sy');
  });

  it('swaps players before a match starts and logs it, but not afterwards', async () => {
    const { open, court, bracket, entries } = await bracketCtx();
    const qf = findMatch(bracket, 1, 1);
    await ok('PUT', `/api/matches/${qf.id}/players`, {
      redEntryId: qf.white!.entryId,
      whiteEntryId: qf.red!.entryId,
      note: 'Sides swapped at the table',
    });
    const b = await ok<BracketDto>('GET', `/api/divisions/${open.id}/bracket`);
    expect(findMatch(b, 1, 1)).toMatchObject({
      red: { name: 'Eli Go' },
      white: { name: 'Dina Sy' },
    });
    const log = app.db.select().from(matchEvents).where(eq(matchEvents.matchId, qf.id)).all();
    expect(JSON.parse(log[0]!.payloadJson)).toMatchObject({ kind: 'players_changed' });

    // A second edit is still allowed (edits add events, but the match has not started).
    await ok('PUT', `/api/matches/${qf.id}/players`, {
      redEntryId: qf.red!.entryId,
      whiteEntryId: qf.white!.entryId,
    });

    expect(
      await errorCode('PUT', `/api/matches/${qf.id}/players`, {
        redEntryId: qf.red!.entryId,
        whiteEntryId: qf.red!.entryId,
      }),
    ).toBe('VALIDATION');

    // Players from another division are refused.
    const otherDiv = await ok<DivisionDto>('POST', '/api/divisions', { name: 'Kids', rules: {} });
    const fe = (await ok<PlayerDto[]>('GET', '/api/players')).find((p) => p.name === 'Fe Tan')!;
    const [kid] = await ok<EntryDto[]>('POST', `/api/divisions/${otherDiv.id}/entries`, {
      playerIds: [fe.id],
    });
    expect(
      await errorCode('PUT', `/api/matches/${qf.id}/players`, {
        redEntryId: kid!.id,
        whiteEntryId: entries[0]!.id,
      }),
    ).toBe('VALIDATION');

    await ok('POST', `/api/matches/${qf.id}/court`, { courtId: court(1) });
    playMatch(court(1), qf.id, 'red');
    expect(
      await errorCode('PUT', `/api/matches/${qf.id}/players`, {
        redEntryId: qf.white!.entryId,
        whiteEntryId: qf.red!.entryId,
      }),
    ).toBe('MATCH_STARTED');
  });
});

describe('draw order mode', () => {
  it('builds exactly the chart the admin typed, with gaps as byes', async () => {
    const { open } = await tournamentWithImport();
    const entries = await ok<EntryDto[]>('GET', `/api/divisions/${open.id}/entries`);
    const byName = (n: string) => entries.find((e) => e.name === n)!.id;
    // 5 players in 8 places. Eli alone at the top (position 2 empty = bye).
    await ok('PUT', `/api/divisions/${open.id}/seeds`, {
      seeds: [
        { entryId: byName('Eli Go'), seed: 1 },
        { entryId: byName('Ana Reyes'), seed: 3 },
        { entryId: byName('Dina Sy'), seed: 4 },
        { entryId: byName('Ben Cruz'), seed: 5 },
        { entryId: byName('Carl Lim'), seed: 7 },
      ],
    });
    const b = await ok<BracketDto>('POST', `/api/divisions/${open.id}/bracket`, {
      mode: 'positions',
    });
    expect(b.seedingMode).toBe('positions');
    expect(b.rounds[0]!.matches.map((m) => [m.red?.name ?? null, m.white?.name ?? null])).toEqual([
      ['Eli Go', null],
      ['Ana Reyes', 'Dina Sy'],
      ['Ben Cruz', null],
      ['Carl Lim', null],
    ]);
    expect(findMatch(b, 2, 1)).toMatchObject({
      red: { name: 'Ben Cruz' },
      white: { name: 'Carl Lim' },
    });
  });

  it('rejects a draw that would make two byes meet, with the reason', async () => {
    const { open } = await tournamentWithImport();
    const entries = await ok<EntryDto[]>('GET', `/api/divisions/${open.id}/entries`);
    await ok('PUT', `/api/divisions/${open.id}/seeds`, {
      seeds: entries.map((e, i) => ({ entryId: e.id, seed: i + 3 })), // positions 3..7
    });
    const r = await call('POST', `/api/divisions/${open.id}/bracket`, { mode: 'positions' });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({
      error: { message: expect.stringMatching(/Positions 1 and 2 are both empty/) },
    });
  });
});
