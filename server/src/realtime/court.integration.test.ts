import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activeBout,
  scoreOf,
  timerValueMs,
  type AdminMatchDto,
  type ClientToServerEvents,
  type CourtBoardDto,
  type CourtSnapshot,
  type MatchLogDto,
  type OperatorCommand,
  type OperatorCommandInput,
  type PlayerDto,
  type ServerToClientEvents,
  type Shimpan,
} from '@kendo/shared';
import { eq } from 'drizzle-orm';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../app.js';
import { courts, matches } from '../db/schema.js';
import { seedDemoIfEmpty } from '../dev/demo-seed.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

let dir: string;
let dbPath: string;
let app: App;
let url: string;
const clients: Client[] = [];
let cmdCounter = 0;
const cmdId = () => `test-cmd-${++cmdCounter}-${Date.now()}`;

async function start(): Promise<void> {
  app = await createApp({ dbPath });
  await app.fastify.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.fastify.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${addr.port}`;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kendo-it-'));
  dbPath = join(dir, 'it.db');
  await start();
  seedDemoIfEmpty(app.db);
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

function client(): Client {
  const c: Client = connect(url, { transports: ['websocket'], reconnection: false });
  clients.push(c);
  return c;
}

async function joinCourt(role: 'operator' | 'display', courtNumber = 1) {
  const c = client();
  const res = await c.emitWithAck('court:join', { courtNumber, role });
  if (!res.ok) throw new Error(res.error.message);
  return { c, snapshot: res.data };
}

function nextState(c: Client, pred: (s: CourtSnapshot) => boolean = () => true, ms = 2_000) {
  return new Promise<CourtSnapshot>((resolve, reject) => {
    const timer = setTimeout(() => {
      c.off('court:state', on);
      reject(new Error('timed out waiting for court:state'));
    }, ms);
    const on = (s: CourtSnapshot) => {
      if (!pred(s)) return;
      clearTimeout(timer);
      c.off('court:state', on);
      resolve(s);
    };
    c.on('court:state', on);
  });
}

type Cmd = OperatorCommandInput;

async function send(c: Client, matchId: number, cmd: Cmd, clientCmdId = cmdId()) {
  return c.emitWithAck('match:command', { ...cmd, matchId, clientCmdId } as OperatorCommand);
}

async function operatorWithLoadedMatch() {
  const op = await joinCourt('operator');
  const first = op.snapshot.queue[0];
  if (!first) throw new Error('empty queue');
  const res = await op.c.emitWithAck('match:load', { matchId: first.id, clientCmdId: cmdId() });
  expect(res).toEqual({ ok: true, data: undefined });
  return { ...op, matchId: first.id };
}

const bout = (s: CourtSnapshot) => {
  const b = s.current ? activeBout(s.current.state) : null;
  if (!b) throw new Error('no bout');
  return b;
};

describe('joining a court', () => {
  it('sends the full court state on join', async () => {
    const { snapshot } = await joinCourt('display');
    expect(snapshot.court.number).toBe(1);
    expect(snapshot.current).toBeNull();
    expect(snapshot.queue).toHaveLength(3);
    expect(snapshot.queue[0]).toMatchObject({ matchNumber: 1, red: { name: 'Kenji Tanaka' } });
  });

  it('rejects bad input and unknown courts with clear errors', async () => {
    const c = client();
    expect(
      await c.emitWithAck('court:join', { courtNumber: 'one', role: 'display' } as never),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
    expect(await c.emitWithAck('court:join', { courtNumber: 9, role: 'display' })).toMatchObject({
      ok: false,
      error: { code: 'COURT_NOT_FOUND' },
    });
  });

  it('answers clock pings with server time', async () => {
    const c = client();
    const before = Date.now();
    const serverNow = await c.emitWithAck('time:ping', before);
    expect(serverNow).toBeGreaterThanOrEqual(before - 50);
    expect(serverNow).toBeLessThanOrEqual(Date.now() + 50);
  });
});

describe('operator commands', () => {
  it('refuses commands from displays and from sockets that have not joined', async () => {
    const display = await joinCourt('display');
    expect(await send(display.c, 1, { type: 'startTimer' })).toMatchObject({
      error: { code: 'FORBIDDEN' },
    });
    expect(await send(client(), 1, { type: 'startTimer' })).toMatchObject({
      error: { code: 'NOT_JOINED' },
    });
  });

  it('loads a match and broadcasts it to the court', async () => {
    const display = await joinCourt('display');
    const update = nextState(display.c, (s) => s.current !== null);
    const { matchId } = await operatorWithLoadedMatch();
    const s = await update;
    expect(s.current?.match.id).toBe(matchId);
    expect(s.current?.state.loaded).toBe(true);
    expect(s.queue).toHaveLength(2);
    const row = app.db.select().from(matches).where(eq(matches.id, matchId)).get();
    expect(row?.status).toBe('in_progress');
  });

  it('broadcasts every scoring change to the display', async () => {
    const display = await joinCourt('display');
    const { c, matchId } = await operatorWithLoadedMatch();
    const update = nextState(display.c, (s) => s.current !== null && bout(s).points.length === 1);
    expect(await send(c, matchId, { type: 'score', side: 'red', technique: 'men' })).toMatchObject({
      ok: true,
    });
    const s = await update;
    expect(bout(s).points[0]).toMatchObject({ side: 'red', kind: 'men' });
  });

  it('applies a retried command only once', async () => {
    const { c, matchId } = await operatorWithLoadedMatch();
    const id = cmdId();
    await send(c, matchId, { type: 'score', side: 'white', technique: 'kote' }, id);
    expect(
      await send(c, matchId, { type: 'score', side: 'white', technique: 'kote' }, id),
    ).toMatchObject({
      ok: true,
    });
    const { snapshot } = await joinCourt('display');
    expect(scoreOf(bout(snapshot), 'white')).toBe(1);
  });

  it('returns errors for invalid or stale commands and keeps serving', async () => {
    const { c, matchId } = await operatorWithLoadedMatch();
    expect(
      await send(c, matchId, { type: 'score', side: 'red', technique: 'hiza' } as never),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
    expect(await send(c, matchId + 1, { type: 'startTimer' })).toMatchObject({
      error: { code: 'WRONG_MATCH' },
    });
    expect(await send(c, matchId, { type: 'undo' })).toMatchObject({
      error: { code: 'NOTHING_TO_UNDO' },
    });
    // An emit without an ack callback must not crash the server.
    c.emit('match:command', { nonsense: true } as never, undefined as never);
    expect(await send(c, matchId, { type: 'startTimer' })).toMatchObject({ ok: true });
  });

  it('will not load another match while one is in progress, but will after completion', async () => {
    const { c, matchId, snapshot } = await operatorWithLoadedMatch();
    const second = snapshot.queue[1]!.id;
    expect(
      await c.emitWithAck('match:load', { matchId: second, clientCmdId: cmdId() }),
    ).toMatchObject({
      error: { code: 'COURT_BUSY' },
    });
    await send(c, matchId, { type: 'score', side: 'red', technique: 'men' });
    await send(c, matchId, { type: 'score', side: 'red', technique: 'do' });
    expect(await send(c, matchId, { type: 'completeMatch' })).toMatchObject({ ok: true });

    const row = app.db.select().from(matches).where(eq(matches.id, matchId)).get();
    expect(row).toMatchObject({ status: 'completed', winnerSide: 'red', resultType: 'points' });
    // The finished match stays on screen until the next one is loaded.
    const court = app.db.select().from(courts).where(eq(courts.number, 1)).get();
    expect(court?.currentMatchId).toBe(matchId);

    expect(
      await c.emitWithAck('match:load', { matchId: second, clientCmdId: cmdId() }),
    ).toMatchObject({ ok: true });
  });

  it('returns an unfinished match to the front of the queue with its scores cleared', async () => {
    const { c, matchId, snapshot } = await operatorWithLoadedMatch();
    const second = snapshot.queue[1]!.id;
    await send(c, matchId, { type: 'score', side: 'red', technique: 'men' });
    await send(c, matchId, { type: 'startTimer' });

    const cleared = nextState(c, (s) => s.current === null);
    expect(await send(c, matchId, { type: 'returnToQueue', reason: 'Loaded by mistake' })).toEqual({
      ok: true,
      data: undefined,
    });
    const s = await cleared;
    expect(s.queue.map((m) => m.id)).toEqual([matchId, second, snapshot.queue[2]!.id]);
    expect(app.db.select().from(matches).where(eq(matches.id, matchId)).get()).toMatchObject({
      status: 'on_deck',
      queuePosition: 0,
    });

    // The court is free: another match can go on, and the returned one later starts clean.
    expect(
      await c.emitWithAck('match:load', { matchId: second, clientCmdId: cmdId() }),
    ).toMatchObject({ ok: true });
    const admin = (id: number) =>
      app.fastify.inject({
        method: 'POST',
        url: `/api/matches/${id}/return-to-queue`,
        payload: { reason: 'Wrong court order' },
      });
    expect((await admin(matchId)).statusCode).toBe(409); // waiting, not on court
    expect((await admin(second)).statusCode).toBe(200);
    expect(await c.emitWithAck('match:load', { matchId, clientCmdId: cmdId() })).toMatchObject({
      ok: true,
    });
    const { snapshot: reloaded } = await joinCourt('display');
    expect(reloaded.current?.match.id).toBe(matchId);
    expect(bout(reloaded).points).toEqual([]);
    expect(bout(reloaded).timer.running).toBe(false);

    const log = await app.fastify.inject({ url: `/api/matches/${matchId}/log` });
    const texts = (log.json().data.events as { text: string }[]).map((e) => e.text);
    expect(texts).toContain(
      'Operator returned the match to the queue; its scores were cleared (Loaded by mistake)',
    );
  });

  it('rejects loading a match queued on another court', async () => {
    const other = await joinCourt('operator', 2);
    const op = await joinCourt('operator', 1);
    const foreign = other.snapshot.queue[0]!.id;
    expect(
      await op.c.emitWithAck('match:load', { matchId: foreign, clientCmdId: cmdId() }),
    ).toMatchObject({
      error: { code: 'WRONG_MATCH' },
    });
  });
});

describe('server-authoritative timer', () => {
  it('expires the timer on the server and broadcasts it', async () => {
    const display = await joinCourt('display');
    const { c, matchId } = await operatorWithLoadedMatch();
    await send(c, matchId, { type: 'setTime', ms: 300 });
    const expired = nextState(display.c, (s) => s.current !== null && bout(s).timeExpired);
    await send(c, matchId, { type: 'startTimer' });
    const s = await expired;
    expect(bout(s).timer.running).toBe(false);
    expect(timerValueMs(bout(s).timer, Date.now())).toBe(0);
  });

  it('a reconnecting display gets the latest state, including changes it missed', async () => {
    const { c, matchId } = await operatorWithLoadedMatch();
    const first = await joinCourt('display');
    first.c.disconnect();
    await send(c, matchId, { type: 'startTimer' });
    await send(c, matchId, { type: 'hansoku', side: 'white' });
    const again = await joinCourt('display');
    const b = bout(again.snapshot);
    expect(b.hansoku.white).toBe(1);
    expect(b.started).toBe(true);
  });

  it('keeps a running timer across a server restart', async () => {
    const { c, matchId } = await operatorWithLoadedMatch();
    await send(c, matchId, { type: 'startTimer' });
    const startedAt = bout((await joinCourt('display')).snapshot).timer.startedAt;

    for (const cl of clients.splice(0)) cl.disconnect();
    await app.close();
    await start();

    const { snapshot } = await joinCourt('display');
    expect(snapshot.current?.match.id).toBe(matchId);
    expect(bout(snapshot).timer).toMatchObject({ running: true, startedAt });
    expect(timerValueMs(bout(snapshot).timer, Date.now())).toBeLessThan(300_000);
  });

  it('expires a timer that ran out while the server was down', async () => {
    const { c, matchId } = await operatorWithLoadedMatch();
    await send(c, matchId, { type: 'setTime', ms: 200 });
    await send(c, matchId, { type: 'startTimer' });

    for (const cl of clients.splice(0)) cl.disconnect();
    app.matches.dispose(); // simulate the process dying before the expiry fired
    await app.close();
    await new Promise((r) => setTimeout(r, 300));
    await start();
    await new Promise((r) => setTimeout(r, 50));

    const { snapshot } = await joinCourt('display');
    expect(bout(snapshot).timeExpired).toBe(true);
    expect(bout(snapshot).timer.running).toBe(false);
  });
});

describe('removing a match from the queue', () => {
  it('lets the operator take a waiting match off their own court only', async () => {
    const op = await joinCourt('operator', 1);
    const [first, second, third] = op.snapshot.queue.map((m) => m.id);
    const display = await joinCourt('display', 2);

    // Not from another court's screen, and not from a display.
    const other = await joinCourt('operator', 2);
    expect(
      await other.c.emitWithAck('match:dequeue', { matchId: second!, clientCmdId: cmdId() }),
    ).toMatchObject({ ok: false, error: { code: 'WRONG_MATCH' } });
    expect(
      await display.c.emitWithAck('match:dequeue', { matchId: second!, clientCmdId: cmdId() }),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    const updated = nextState(op.c, (s) => s.queue.length === 2);
    expect(
      await op.c.emitWithAck('match:dequeue', { matchId: second!, clientCmdId: cmdId() }),
    ).toEqual({ ok: true, data: undefined });
    expect((await updated).queue.map((m) => m.id)).toEqual([first, third]);
    expect(app.db.select().from(matches).where(eq(matches.id, second!)).get()).toMatchObject({
      courtId: null,
      queuePosition: null,
    });

    // A match already loaded on court cannot be removed this way.
    await op.c.emitWithAck('match:load', { matchId: first!, clientCmdId: cmdId() });
    expect(
      await op.c.emitWithAck('match:dequeue', { matchId: first!, clientCmdId: cmdId() }),
    ).toMatchObject({ ok: false });
  });
});

describe('shimpan', () => {
  const rest = async <T = unknown>(method: string, path: string, body?: unknown) => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await res.json()) as { ok: boolean; data: T; error?: { code: string } };
  };
  const names = (s: Shimpan | null | undefined) => [
    s?.shushin?.name ?? null,
    ...(s?.fukushin ?? []).map((f) => f?.name ?? null),
  ];

  it("keeps a court's shimpan pool, leaves new matches unnoted, keeps shimpan through a return to queue, and logs corrections", async () => {
    const players = (await rest<PlayerDto[]>('GET', '/api/players')).data;
    const id = (name: string) => players.find((p) => p.name === name)!.id;
    const [sato, cruz, lim] = [id('Hiroshi Sato'), id('Liza Cruz'), id('Daniel Lim')];
    // Someone who is only there to judge.
    const ono = (
      await rest<PlayerDto>('POST', '/api/players', {
        name: 'Ono Sensei',
        dojo: 'Guest',
        isShimpan: true,
      })
    ).data;
    expect(ono.isShimpan).toBe(true);

    // Court 1's pool, in the order added; the same person twice is refused.
    expect(
      (await rest('PUT', '/api/courts/1/shimpan', { playerIds: [ono.id, sato, ono.id] })).error,
    ).toMatchObject({ code: 'VALIDATION' });
    expect((await rest('PUT', '/api/courts/1/shimpan', { playerIds: [ono.id, sato] })).ok).toBe(
      true,
    );
    expect((await rest('PUT', '/api/courts/2/shimpan', { playerIds: [sato] })).ok).toBe(true);
    const board = (await rest<CourtBoardDto[]>('GET', '/api/courts/board')).data;
    expect(board.map((b) => b.shimpanPool.map((p) => p.name))).toEqual([
      ['Ono Sensei', 'Hiroshi Sato'],
      ['Hiroshi Sato'],
      [],
      [],
    ]);
    const pooled = (await rest<PlayerDto[]>('GET', '/api/players')).data;
    const courtsOf = (pid: number) => pooled.find((p) => p.id === pid)?.shimpanCourts;
    expect([courtsOf(ono.id), courtsOf(sato), courtsOf(cruz)]).toEqual([[1], [1, 2], []]);
    // Someone in a court's pool can't be deleted.
    expect((await rest('DELETE', `/api/players/${ono.id}`)).error).toMatchObject({
      code: 'PLAYER_IS_SHIMPAN',
    });

    // A pool has no positions, so a loaded match starts with nobody noted.
    const op = await operatorWithLoadedMatch();
    const joined = await op.c.emitWithAck('court:join', { courtNumber: 1, role: 'operator' });
    expect(joined.ok && joined.data.current?.match.shimpan).toBeNull();

    // The operator notes the shimpan while the match is live; scoring is untouched.
    expect(
      await send(op.c, op.matchId, { type: 'score', side: 'red', technique: 'men' }),
    ).toMatchObject({ ok: true });
    expect(
      await send(op.c, op.matchId, {
        type: 'setShimpan',
        shimpan: { shushin: sato, fukushin: [cruz, null] },
      }),
    ).toMatchObject({ ok: true });
    const changed = nextState(
      op.c,
      (s) => s.current?.match.shimpan?.fukushin[1]?.name === 'Daniel Lim',
    );
    expect(
      await send(op.c, op.matchId, {
        type: 'setShimpan',
        shimpan: { shushin: sato, fukushin: [cruz, lim] },
      }),
    ).toMatchObject({ ok: true });
    const after = await changed;
    expect(bout(after).points).toHaveLength(1);

    // Return to queue clears the score but not who judged it.
    await send(op.c, op.matchId, { type: 'returnToQueue', reason: 'Player not ready' });
    const m = (await rest<AdminMatchDto[]>('GET', '/api/matches')).data.find(
      (x) => x.id === op.matchId,
    );
    expect(names(m?.shimpan)).toEqual(['Hiroshi Sato', 'Liza Cruz', 'Daniel Lim']);

    // Loading it again keeps what was noted.
    await op.c.emitWithAck('match:load', { matchId: op.matchId, clientCmdId: cmdId() });
    await rest('PUT', `/api/matches/${op.matchId}/result`, { winner: 'red', reason: 'No show' });

    // An admin corrects it after the match ended.
    const fixed = await rest<AdminMatchDto>('PUT', `/api/matches/${op.matchId}/shimpan`, {
      shushin: ono.id,
      fukushin: [cruz, lim],
      note: 'From the shimpan table sheet',
    });
    expect(names(fixed.data.shimpan)).toEqual(['Ono Sensei', 'Liza Cruz', 'Daniel Lim']);
    expect(fixed.data.status).toBe('completed');

    const log = (await rest<MatchLogDto>('GET', `/api/matches/${op.matchId}/log`)).data.events.map(
      (e) => e.text,
    );
    expect(log.filter((t) => t.includes('shimpan'))).toEqual([
      'Operator noted the shimpan: shushin Hiroshi Sato; fukushin Liza Cruz and —',
      'Operator noted the shimpan: shushin Hiroshi Sato; fukushin Liza Cruz and Daniel Lim (was shushin Hiroshi Sato; fukushin Liza Cruz and —)',
      'Admin noted the shimpan: shushin Ono Sensei; fukushin Liza Cruz and Daniel Lim (was shushin Hiroshi Sato; fukushin Liza Cruz and Daniel Lim) (From the shimpan table sheet)',
    ]);

    // A shimpan on a match can't be deleted from the players list.
    expect((await rest('DELETE', `/api/players/${ono.id}`)).error).toMatchObject({
      code: 'PLAYER_IS_SHIMPAN',
    });
  });
});
