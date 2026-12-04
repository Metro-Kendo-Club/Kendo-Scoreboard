import { describe, expect, it } from 'vitest';
import { MatchHarness } from '../reducer/test-harness.js';
import { DEFAULT_RULES } from '../domain/rules.js';
import { formatClock } from './labels.js';
import type { CourtSnapshot, MatchSummary } from './protocol.js';
import { matchView, nextQueued } from './view-model.js';

const summary: MatchSummary = {
  id: 1,
  matchNumber: 7,
  divisionName: 'Open',
  round: 1,
  roundLabel: 'Final',
  format: 'individual',
  status: 'in_progress',
  red: { entryId: 1, playerId: 1, teamId: null, name: 'Aka Player', dojo: 'Dojo A' },
  white: { entryId: 2, playerId: 2, teamId: null, name: 'Shiro Player', dojo: 'Dojo B' },
};

function snap(h: MatchHarness): CourtSnapshot {
  return {
    court: { id: 1, number: 1, name: null },
    current: { match: summary, state: h.state },
    queue: [],
    serverNow: h.now,
  };
}

describe('formatClock', () => {
  it('rounds countdowns up and count-ups down', () => {
    expect(formatClock(300_000)).toBe('5:00');
    expect(formatClock(299_001)).toBe('5:00');
    expect(formatClock(1)).toBe('0:01');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-5)).toBe('0:00');
    expect(formatClock(65_999, 'up')).toBe('1:05');
  });
});

describe('matchView', () => {
  it('is null when nothing is loaded', () => {
    const h = new MatchHarness();
    expect(matchView({ ...snap(h), current: null }, h.now)).toBeNull();
  });

  it('renders the timer from server time', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    const v = matchView(snap(h), h.now + 61_500);
    expect(v).toMatchObject({ timerText: '3:59', timerRunning: true, timerMode: 'down' });
  });

  it('lists point symbols per side and the hansoku count', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' });
    const v = matchView(snap(h), h.now);
    expect(v?.red.points.map((p) => p.symbol)).toEqual(['K']);
    expect(v?.white.points.map((p) => p.symbol)).toEqual(['H']);
    expect(v?.red.hansoku).toBe(2);
    expect(v?.canUndo).toBe(true);
  });

  it('marks only the first point of the match, whichever side scored it', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    let v = matchView(snap(h), h.now);
    expect(v?.white.points.map((p) => [p.symbol, p.first])).toEqual([['M', true]]);
    expect(v?.red.points.map((p) => [p.symbol, p.first])).toEqual([
      ['K', false],
      ['M', false],
    ]);

    // Undo back to white's men alone, then remove it: red's next point becomes the first.
    h.ok({ type: 'undo' });
    h.ok({ type: 'undo' });
    h.ok({ type: 'undo' });
    h.ok({ type: 'hansoku', side: 'white' });
    h.ok({ type: 'hansoku', side: 'white' }); // gives red a point (H)
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    v = matchView(snap(h), h.now);
    expect(v?.red.points.map((p) => [p.symbol, p.first])).toEqual([['H', true]]);
    expect(v?.white.points.map((p) => [p.symbol, p.first])).toEqual([['D', false]]);
  });

  it('marks the winner and switches the controls once decided', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    const v = matchView(snap(h), h.now);
    expect(v).toMatchObject({
      canScore: false,
      canStartTimer: false,
      canComplete: true,
      canDeclare: false,
      outcomeText: 'Shiro Player wins — Points',
    });
    expect(v?.white.isWinner).toBe(true);
    expect(v?.red.isWinner).toBe(false);
  });

  it('offers encho when tied at time and shows a count-up', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(300_000);
    h.ok({ type: 'expireTimer' });
    expect(matchView(snap(h), h.now)).toMatchObject({ canStartEncho: true, canComplete: false });
    h.ok({ type: 'startEncho' });
    h.ok({ type: 'startTimer' });
    expect(matchView(snap(h), h.now + 12_000)).toMatchObject({
      phase: 'encho',
      timerMode: 'up',
      timerText: '0:12',
    });
  });

  it('freezes everything after completion', () => {
    const h = new MatchHarness();
    h.ok({ type: 'declareWinner', side: 'red', resultType: 'forfeit', reason: 'Injury' });
    h.ok({ type: 'completeMatch' });
    expect(matchView(snap(h), h.now)).toMatchObject({
      completed: true,
      canScore: false,
      canUndo: false,
      canComplete: false,
      outcomeText: 'Aka Player wins — Forfeit (Injury)',
    });
  });

  it('nextQueued returns the head of the queue', () => {
    const h = new MatchHarness();
    expect(nextQueued({ ...snap(h), queue: [summary] })?.id).toBe(1);
    expect(nextQueued(snap(h))).toBeNull();
  });
});

describe('matchView for team matches', () => {
  const member = (playerId: number, name: string) => ({ playerId, name, rank: null });
  const teamMatch = (red: (string | null)[], white: (string | null)[]) => {
    const h = new MatchHarness({}, false);
    const side = (names: (string | null)[], base: number) =>
      names.map((n, i) => (n ? member(base + i, n) : null));
    h.ok({
      type: 'load',
      rules: { ...DEFAULT_RULES, enchoEnabled: false },
      courtId: 1,
      format: 'team',
      boutCount: red.length,
      lineup: { red: side(red, 10), white: side(white, 20) },
    });
    return h;
  };
  const view = (h: MatchHarness) => {
    const s = snap(h);
    s.current!.match = { ...summary, format: 'team' };
    return matchView(s, h.now)!;
  };

  it('lists 3-person positions with players, fusensho, and the running tally', () => {
    const h = teamMatch(['A', null, 'C'], ['X', 'Y', 'Z']);
    let v = view(h);
    expect(v.team!.rows.map((r) => [r.label, r.red?.name ?? null, r.white?.name])).toEqual([
      ['Senpo', 'A', 'X'],
      ['Chuken', null, 'Y'],
      ['Taisho', 'C', 'Z'],
    ]);
    expect(v.team!.rows[1]!.endMark).toBe('Fusensho');
    expect(v.team!.rows[1]!.fusensho).toEqual({ red: 0, white: 2 });
    expect(v.team!.rows[0]!.fusensho).toEqual({ red: 0, white: 0 });
    expect(v.team!.tally.white).toEqual({ wins: 1, ippon: 2 });

    // Senpo red wins 2-0: scoring stops before the bout is finished.
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    v = view(h);
    expect(v.canScore).toBe(false);
    expect(v.team!.canFinishBout).toBe(true);
    expect(v.team!.boutResultText).toBe('Senpo: A wins — Points');
    expect(v.team!.rows[0]!.points.red.map((p) => p.symbol)).toEqual(['M', 'K']);

    h.ok({ type: 'completeBout', draw: false });
    v = view(h);
    // Chuken was a fusensho, so taisho is next.
    expect(v.team!.current.label).toBe('Taisho');
    expect(v.team!.rows[0]!.endMark).toBe('✓');
    expect(v.canScore).toBe(true);
    expect(v.outcome).toBeNull();
  });

  it('offers the daihyosen when level and labels its row with the representatives', () => {
    const h = teamMatch(['A', 'B', 'C'], ['X', 'Y', 'Z']);
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'startTimer' });
    h.advance(h.state.rules.matchTimeMs);
    h.ok({ type: 'expireTimer' });
    expect(view(h).team!.canDrawBout).toBe(true);
    h.ok({ type: 'completeBout', draw: false });

    let v = view(h);
    expect(v.team!.rows[2]!.endMark).toBe('×');
    expect(v.team!.canStartDaihyosen).toBe(true);
    expect(v.canComplete).toBe(false);
    expect(v.team!.members.white.map((m) => m.member.name)).toEqual(['X', 'Y', 'Z']);

    h.ok({ type: 'startDaihyosen', red: 2, white: 0 });
    v = view(h);
    expect(v.team!.current).toMatchObject({ label: 'Daihyosen', red: { name: 'C' } });
    expect(v.team!.current.white?.name).toBe('X');
    expect(v.timerMode).toBe('up');
  });
});
