import { describe, expect, it } from 'vitest';
import { MatchHarness } from '../reducer/test-harness.js';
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
