import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  BracketDto,
  DivisionDto,
  EntryDto,
  MatchHistoryDto,
  MatchLogDto,
  PlayerDto,
  PlayerHistoryDto,
  ScoreCorrectionPreviewDto,
  ScoreLogBoutDto,
  Side,
  TournamentDto,
} from '@kendo/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../app.js';
import { findBrowser } from '../pdf/pdf-renderer.js';

let dir: string;
let app: App;
let cmd = 0;
const cmdId = () => `history-test-${++cmd}`;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kendo-history-'));
  app = await createApp({ dbPath: join(dir, 'h.db') });
});

afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

async function ok<T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown): Promise<T> {
  const r = await app.fastify.inject({
    method,
    url,
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  const body = r.json() as { ok: boolean; data: T; error?: { message: string } };
  if (!body.ok) throw new Error(`${url}: ${body.error?.message}`);
  return body.data;
}

/** A 4-player bracket with the first semi-final played (red wins on two men). */
async function playedBracket() {
  const t = await ok<TournamentDto>('POST', '/api/tournament', { name: 'Metro Ken Cup' });
  await ok('POST', '/api/players/import/commit', {
    csv: 'name,dojo,division\nAna,Metro Ken,Open\nBen,Metro Ken,Open\nCarl,Metro Ken,Open\nDina,Metro Ken,Open',
  });
  const div = (await ok<DivisionDto[]>('GET', '/api/divisions'))[0]!;
  const entries = await ok<EntryDto[]>('GET', `/api/divisions/${div.id}/entries`);
  await ok('PUT', `/api/divisions/${div.id}/seeds`, {
    seeds: entries.map((e, i) => ({ entryId: e.id, seed: i + 1 })),
  });
  const b = await ok<BracketDto>('POST', `/api/divisions/${div.id}/bracket`, { mode: 'manual' });
  const sf = b.rounds[0]!.matches[0]!; // Ana (1) v Dina (4)
  const court = t.courts[0]!.id;
  await ok('POST', `/api/matches/${sf.id}/court`, { courtId: court });
  const run = (c: Parameters<App['matches']['execute']>[1]) => {
    const res = app.matches.execute(court, c);
    if (!res.ok) throw new Error(res.error.message);
  };
  app.matches.loadMatch(court, sf.id, cmdId());
  const score = (side: Side) =>
    run({ type: 'score', side, technique: 'men', matchId: sf.id, clientCmdId: cmdId() });
  score('red');
  run({ type: 'hansoku', side: 'white', matchId: sf.id, clientCmdId: cmdId() });
  run({ type: 'undo', matchId: sf.id, clientCmdId: cmdId() });
  score('red');
  run({ type: 'completeMatch', matchId: sf.id, clientCmdId: cmdId() });
  return { div, sf };
}

describe('history', () => {
  it('lists matches with scores and statuses, without byes', async () => {
    await playedBracket();
    const list = await ok<MatchHistoryDto[]>('GET', '/api/history');
    expect(list.map((m) => [m.matchNumber, m.roundLabel, m.status])).toEqual([
      [1, 'Semi-final', 'completed'],
      [2, 'Semi-final', 'scheduled'],
      [3, 'Final', 'scheduled'],
    ]);
    expect(list[0]).toMatchObject({
      winnerSide: 'red',
      resultType: 'points',
      score: { red: ['M', 'M'], white: [] },
    });
    expect(list[0]!.completedAt).toEqual(expect.any(Number));
    expect(list[1]!.score).toBeNull();
  });

  it("shows a player's matches from their side, with wins and losses", async () => {
    await playedBracket();
    const players = await ok<PlayerDto[]>('GET', '/api/players');
    const ana = await ok<PlayerHistoryDto>(
      'GET',
      `/api/players/${players.find((p) => p.name === 'Ana')!.id}/history`,
    );
    expect(ana).toMatchObject({ wins: 1, losses: 0 });
    expect(ana.matches.map((m) => [m.roundLabel, m.side, m.opponent?.name ?? null, m.won])).toEqual(
      [
        ['Semi-final', 'red', 'Dina', true],
        ['Final', 'red', null, null],
      ],
    );
    const dina = await ok<PlayerHistoryDto>(
      'GET',
      `/api/players/${players.find((p) => p.name === 'Dina')!.id}/history`,
    );
    expect(dina).toMatchObject({ wins: 0, losses: 1 });
    expect(dina.matches[0]).toMatchObject({ side: 'white', won: false });
  });

  it('gives a readable event log for a match, including undone actions', async () => {
    const { sf } = await playedBracket();
    const log = await ok<MatchLogDto>('GET', `/api/matches/${sf.id}/log`);
    expect(log.events.map((e) => [e.text, e.undone])).toEqual([
      ['Match loaded on court A (5:00, first to 2)', false],
      ['Red (Ana) scored men', false],
      ['Hansoku to White (Dina)', true],
      ['Undo: hansoku to White (Dina)', false],
      ['Red (Ana) scored men', false],
      ['Match finished: Red (Ana) wins (Points)', false],
    ]);
  });

  it("changes a finished match's stage, logs it and lists it on the report", async () => {
    const { div, sf } = await playedBracket();
    const relabel = (label: string, note = '') =>
      ok<MatchHistoryDto>('PUT', `/api/matches/${sf.id}/label`, { label, note });
    expect(await relabel('Semifinal A', 'Typo on the day')).toMatchObject({
      label: 'Semifinal A',
      roundLabel: 'Semifinal A',
      status: 'completed',
      winnerSide: 'red',
    });
    await relabel('Semifinal A'); // unchanged: not logged again
    // Cleared, a bracket match falls back to its round's name.
    expect(await relabel('  ')).toMatchObject({ label: null, roundLabel: 'Semi-final' });
    const log = await ok<MatchLogDto>('GET', `/api/matches/${sf.id}/log`);
    expect(log.events.slice(-2).map((e) => e.text)).toEqual([
      'Admin set the stage to Semifinal A (Typo on the day)',
      'Admin cleared the stage (was Semifinal A)',
    ]);
    const report = await app.fastify.inject({ url: `/api/divisions/${div.id}/report` });
    expect(report.body).toContain('Stage changed — Typo on the day');
  });
});

describe('score corrections', () => {
  it('corrects a finished match, moves the new winner on, and logs it', async () => {
    const { sf } = await playedBracket();
    const url = `/api/matches/${sf.id}/score-correction`;
    const [bout] = await ok<ScoreLogBoutDto[]>('GET', `/api/matches/${sf.id}/score-log`);
    // The undone hansoku is not on the score; only Ana's two men are.
    expect(bout!.marks.map((m) => [m.side, m.technique])).toEqual([
      ['red', 'men'],
      ['red', 'men'],
    ]);
    const flip = {
      boutIndex: 0,
      remove: bout!.marks.map((m) => m.seq),
      add: [
        { side: 'white', mark: 'kote' },
        { side: 'white', mark: 'do' },
      ],
      reason: 'Scored for the wrong side',
    };
    const preview = await ok<ScoreCorrectionPreviewDto>('POST', url, { ...flip, dryRun: true });
    expect(preview).toMatchObject({
      winnerChanged: true,
      blocked: null,
      after: { winner: 'white', resultType: 'points' },
    });
    // A preview saves nothing.
    expect((await ok<MatchHistoryDto[]>('GET', '/api/history'))[0]!.winnerSide).toBe('red');

    const finishedAt = (await ok<MatchHistoryDto[]>('GET', '/api/history'))[0]!.completedAt;
    await ok('POST', url, flip);
    const list = await ok<MatchHistoryDto[]>('GET', '/api/history');
    expect(list[0]!.completedAt).toBe(finishedAt);
    expect(list[0]).toMatchObject({
      winnerSide: 'white',
      score: { red: [], white: ['K', 'D'] },
    });
    expect(list[2]!.red?.name).toBe('Dina');
    const log = await ok<MatchLogDto>('GET', `/api/matches/${sf.id}/log`);
    expect(log.events.filter((e) => e.correction).map((e) => [e.text, e.correction])).toEqual([
      ['Red (Ana) scored men', 'removed'],
      ['Red (Ana) scored men', 'removed'],
      ['White (Dina) scored kote', 'added'],
      ['White (Dina) scored do', 'added'],
    ]);
    expect(log.events.at(-3)!.text).toBe(
      'Admin corrected the score: removed men by Red (Ana), men by Red (Ana); added kote by White (Dina), do by White (Dina); result: White (Dina) wins (Points) (Scored for the wrong side)',
    );

    // Once the final has started, flipping the winner back is refused.
    const sf2 = list[1]!;
    const final = list[2]!;
    await ok('PUT', `/api/matches/${sf2.id}/result`, { winner: 'red', reason: 'No-show' });
    const court = (await ok<TournamentDto>('GET', '/api/tournament')).courts[0]!.id;
    await ok('POST', `/api/matches/${final.id}/court`, { courtId: court });
    expect(app.matches.loadMatch(court, final.id, cmdId()).ok).toBe(true);
    const [again] = await ok<ScoreLogBoutDto[]>('GET', `/api/matches/${sf.id}/score-log`);
    const back = { boutIndex: 0, remove: again!.marks.map((m) => m.seq), add: [], reason: 'x' };
    const tie = await ok<ScoreCorrectionPreviewDto>('POST', url, { ...back, dryRun: true });
    expect(tie.needsWinner).toBe(true);
    const blocked = await ok<ScoreCorrectionPreviewDto>('POST', url, {
      ...back,
      winner: 'red',
      dryRun: true,
    });
    expect(blocked.blocked).toContain('has already started');
    const r = await app.fastify.inject({
      method: 'POST',
      url,
      payload: { ...back, winner: 'red' },
    });
    expect(r.statusCode).toBe(409);
  });

  it('corrects how a finished match ended and lists it on the report', async () => {
    const { div, sf } = await playedBracket();
    const url = `/api/matches/${sf.id}/score-correction`;
    const hantei = { boutIndex: 0, ending: { type: 'decision', winner: 'red' } };
    const preview = await ok<ScoreCorrectionPreviewDto>('POST', url, { ...hantei, dryRun: true });
    expect(preview).toMatchObject({ winnerChanged: false, after: { resultType: 'decision' } });
    // A reason is required to save.
    const r = await app.fastify.inject({ method: 'POST', url, payload: hantei });
    expect(r.statusCode).toBe(400);
    await ok('POST', url, { ...hantei, reason: 'Judges called hantei' });
    const list = await ok<MatchHistoryDto[]>('GET', '/api/history');
    expect(list[0]).toMatchObject({ winnerSide: 'red', resultType: 'decision' });
    const log = await ok<MatchLogDto>('GET', `/api/matches/${sf.id}/log`);
    expect(log.events.at(-1)!.text).toBe(
      'Admin corrected how the match ended: Red (Ana) wins (Decision) (Judges called hantei)',
    );
    const report = await app.fastify.inject({ url: `/api/divisions/${div.id}/report` });
    expect(report.body).toContain('Ending corrected — Judges called hantei');
    const final = await app.fastify.inject({ url: `/api/divisions/${div.id}/report?final=1` });
    expect(final.body).toContain('Final results');
    expect(final.body).not.toContain('Ending corrected');
  });
});

describe('division report', () => {
  it('serves a printable HTML report', async () => {
    const { div } = await playedBracket();
    const r = await app.fastify.inject({ url: `/api/divisions/${div.id}/report` });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/html');
    expect(r.body).toContain('Metro Ken Cup');
    // Two men by red, right of the winner in the results; the first is circled, next to it.
    expect(r.body).toContain(
      '<td class="score"><span class="pt first">M</span><span class="pt">M</span></td>',
    );
  });

  it('explains when no browser is available for PDFs', async () => {
    await app.close();
    app = await createApp({ dbPath: join(dir, 'h.db'), browserPath: null });
    const { div } = await playedBracket();
    const r = await app.fastify.inject({ url: `/api/divisions/${div.id}/report.pdf` });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({ error: { code: 'PDF_UNAVAILABLE' } });
  });

  const browser = findBrowser();
  it.skipIf(!browser)(
    'renders a real PDF with the installed browser',
    async () => {
      const { div } = await playedBracket();
      const r = await app.fastify.inject({ url: `/api/divisions/${div.id}/report.pdf` });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.headers['content-disposition']).toContain('Metro%20Ken%20Cup%20-%20Open.pdf');
      expect(r.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      expect(r.rawPayload.length).toBeGreaterThan(5_000);
    },
    60_000,
  );
});
