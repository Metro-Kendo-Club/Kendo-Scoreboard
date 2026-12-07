import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '../domain/rules.js';
import { timerValueMs } from '../timer/timer.js';
import { decide } from './decide.js';
import { projectMatch, undoneSeqs } from './project.js';
import { matchChanges } from '../history/history.js';
import {
  canStartDaihyosen,
  canStartEncho,
  matchOutcome,
  matchProgress,
  scoreOf,
  teamScore,
} from './selectors.js';
import { initialMatchState } from './state.js';
import { MatchHarness } from './test-harness.js';

const MIN = 60_000;

describe('loading', () => {
  it('rejects commands before a match is loaded', () => {
    const h = new MatchHarness({}, false);
    expect(h.err({ type: 'score', side: 'red', technique: 'men' })).toBe('NOT_LOADED');
    expect(h.err({ type: 'startTimer' })).toBe('NOT_LOADED');
    expect(matchProgress(h.state)).toBe('not_loaded');
  });

  it('snapshots the rules and sets the timer to match time', () => {
    const h = new MatchHarness({ matchTimeMs: 3 * MIN });
    expect(h.state.rules.matchTimeMs).toBe(3 * MIN);
    expect(h.bout.timer).toMatchObject({ mode: 'down', running: false, baseMs: 3 * MIN });
    expect(matchProgress(h.state)).toBe('ready');
  });

  it('cannot be loaded twice', () => {
    const h = new MatchHarness();
    expect(h.err({ type: 'load', rules: DEFAULT_RULES, courtId: 1 })).toBe('ALREADY_LOADED');
  });
});

describe('scoring', () => {
  it('records the technique and phase of every point', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'score', side: 'white', technique: 'tsuki' });
    expect(h.bout.points.map((p) => [p.side, p.kind, p.phase])).toEqual([
      ['red', 'kote', 'regulation'],
      ['white', 'tsuki', 'regulation'],
    ]);
    expect(matchOutcome(h.state)).toBeNull();
  });

  it('first side to two points wins', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'do' });
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    expect(matchOutcome(h.state)).toEqual({ winner: 'white', resultType: 'points', reason: null });
    expect(matchProgress(h.state)).toBe('decided');
  });

  it('respects a configured pointsToWin', () => {
    const h = new MatchHarness({ pointsToWin: 1 });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    expect(matchOutcome(h.state)?.winner).toBe('red');
  });

  it('rejects further scoring, hansoku and timer start once decided', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    expect(h.err({ type: 'score', side: 'white', technique: 'men' })).toBe('MATCH_DECIDED');
    expect(h.err({ type: 'hansoku', side: 'white' })).toBe('MATCH_DECIDED');
    expect(h.err({ type: 'startTimer' })).toBe('MATCH_DECIDED');
    expect(
      h.err({ type: 'declareWinner', side: 'white', resultType: 'decision', reason: 'x' }),
    ).toBe('MATCH_DECIDED');
  });

  it('stops a running timer when a point is scored (yame)', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(30_000);
    const events = h.ok({ type: 'score', side: 'red', technique: 'men' });
    expect(events.map((e) => e.type)).toEqual(['timer_stopped', 'point_scored']);
    expect(h.bout.timer.running).toBe(false);
    expect(timerValueMs(h.bout.timer, h.now + 10_000)).toBe(5 * MIN - 30_000);
  });
});

describe('time expiry', () => {
  it('a lead at time expiry wins by time', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'startTimer' });
    h.advance(5 * MIN);
    h.ok({ type: 'expireTimer' });
    expect(h.bout.timeExpired).toBe(true);
    expect(matchOutcome(h.state)).toEqual({ winner: 'red', resultType: 'time', reason: null });
  });

  it('a point at the buzzer can still be entered after time expiry', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'startTimer' });
    h.advance(5 * MIN);
    h.ok({ type: 'expireTimer' });
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    expect(matchOutcome(h.state)).toBeNull();
    expect(canStartEncho(h.state)).toBe(true);
  });

  it('expireTimer is rejected before the time is up', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(MIN);
    expect(h.err({ type: 'expireTimer' })).toBe('NOT_EXPIRED');
  });

  it('stopping a timer that already ran out marks time as expired', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(6 * MIN);
    h.ok({ type: 'stopTimer' });
    expect(h.bout.timeExpired).toBe(true);
    expect(timerValueMs(h.bout.timer, h.now)).toBe(0);
  });

  it('cannot start a timer with no time left', () => {
    const h = new MatchHarness();
    h.ok({ type: 'setTime', ms: 0 });
    expect(h.err({ type: 'startTimer' })).toBe('TIME_EXPIRED');
  });

  it('adding time after expiry clears the expired flag', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(5 * MIN);
    h.ok({ type: 'expireTimer' });
    h.ok({ type: 'adjustTime', deltaMs: 10_000 });
    expect(h.bout.timeExpired).toBe(false);
    h.ok({ type: 'startTimer' });
  });
});

describe('timer commands', () => {
  it('rejects double start and stop when not running', () => {
    const h = new MatchHarness();
    expect(h.err({ type: 'stopTimer' })).toBe('TIMER_NOT_RUNNING');
    h.ok({ type: 'startTimer' });
    expect(h.err({ type: 'startTimer' })).toBe('TIMER_RUNNING');
  });

  it('marks the match in progress once the timer starts', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    expect(matchProgress(h.state)).toBe('in_progress');
  });

  it('adjusts a running timer without stopping it', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(20_000);
    h.ok({ type: 'adjustTime', deltaMs: -10_000 });
    expect(h.bout.timer.running).toBe(true);
    expect(timerValueMs(h.bout.timer, h.now)).toBe(5 * MIN - 30_000);
  });

  it('rejects a negative adjustment at zero', () => {
    const h = new MatchHarness();
    h.ok({ type: 'setTime', ms: 0 });
    expect(h.err({ type: 'adjustTime', deltaMs: -1_000 })).toBe('INVALID');
  });

  it('survives a restart: state rebuilt from the log has the same running timer', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(42_000);
    const rebuilt = projectMatch(h.events.map((e) => JSON.parse(JSON.stringify(e))));
    const later = h.now + 8_000;
    expect(timerValueMs(rebuilt.bouts[0]!.timer, later)).toBe(5 * MIN - 50_000);
  });
});

describe('hansoku', () => {
  it('the first hansoku gives no point; the second gives the opponent one', () => {
    const h = new MatchHarness();
    h.ok({ type: 'hansoku', side: 'red' });
    expect(h.bout.hansoku.red).toBe(1);
    expect(scoreOf(h.bout, 'white')).toBe(0);

    const events = h.ok({ type: 'hansoku', side: 'red' });
    expect(events.map((e) => e.type)).toEqual(['hansoku_given', 'hansoku_point']);
    expect(events[1]!.causedBySeq).toBe(events[0]!.seq);
    expect(h.bout.hansoku.red).toBe(2);
    expect(h.bout.points).toMatchObject([{ side: 'white', kind: 'hansoku' }]);
  });

  it('the fourth hansoku gives a second point and can decide the match', () => {
    const h = new MatchHarness();
    for (let i = 0; i < 4; i++) h.ok({ type: 'hansoku', side: 'white' });
    expect(scoreOf(h.bout, 'red')).toBe(2);
    expect(matchOutcome(h.state)).toEqual({ winner: 'red', resultType: 'points', reason: null });
  });

  it('hansoku from each side are counted independently', () => {
    const h = new MatchHarness();
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'white' });
    expect(h.bout.points).toHaveLength(0);
    h.ok({ type: 'hansoku', side: 'white' });
    expect(h.bout.points).toMatchObject([{ side: 'red', kind: 'hansoku' }]);
  });

  it('respects a configured hansokuPerPoint', () => {
    const h = new MatchHarness({ hansokuPerPoint: 3 });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' });
    expect(h.bout.points).toHaveLength(0);
    h.ok({ type: 'hansoku', side: 'red' });
    expect(scoreOf(h.bout, 'white')).toBe(1);
  });
});

describe('undo', () => {
  it('reverts the last action and is repeatable', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'undo' });
    expect(h.bout.hansoku.red).toBe(0);
    h.ok({ type: 'undo' });
    expect(h.bout.points.map((p) => p.side)).toEqual(['red']);
    h.ok({ type: 'undo' });
    expect(h.bout.points).toHaveLength(0);
    expect(h.err({ type: 'undo' })).toBe('NOTHING_TO_UNDO');
  });

  it('never deletes events: the log only grows', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    const before = h.events.length;
    h.ok({ type: 'undo' });
    expect(h.events).toHaveLength(before + 1);
    expect(h.events.at(-1)).toMatchObject({ type: 'event_undone', payload: { targetSeq: 2 } });
  });

  it('undoing the second hansoku also removes the point it caused', () => {
    const h = new MatchHarness();
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' });
    expect(scoreOf(h.bout, 'white')).toBe(1);
    h.ok({ type: 'undo' });
    expect(h.bout.hansoku.red).toBe(1);
    expect(scoreOf(h.bout, 'white')).toBe(0);
    // Giving the hansoku again re-derives the point exactly once.
    h.ok({ type: 'hansoku', side: 'red' });
    expect(scoreOf(h.bout, 'white')).toBe(1);
  });

  it('undo of a deciding point reopens the match', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'do' });
    expect(matchProgress(h.state)).toBe('decided');
    h.ok({ type: 'undo' });
    expect(matchOutcome(h.state)).toBeNull();
    h.ok({ type: 'score', side: 'white', technique: 'men' });
  });

  it('skips timer start/stop: undo targets the last scoring action', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'startTimer' });
    h.advance(10_000);
    h.ok({ type: 'stopTimer' });
    h.ok({ type: 'undo' });
    expect(h.bout.points).toHaveLength(0);
    expect(timerValueMs(h.bout.timer, h.now)).toBe(5 * MIN - 10_000);
  });

  it('reverts a time adjustment, including on a running timer', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(10_000);
    h.ok({ type: 'adjustTime', deltaMs: 30_000 });
    h.advance(5_000);
    h.ok({ type: 'undo' });
    expect(h.bout.timer.running).toBe(true);
    expect(timerValueMs(h.bout.timer, h.now)).toBe(5 * MIN - 15_000);
  });

  it('reverts a declared winner', () => {
    const h = new MatchHarness();
    h.ok({ type: 'declareWinner', side: 'white', resultType: 'decision', reason: 'Hantei 2-1' });
    expect(matchOutcome(h.state)?.resultType).toBe('decision');
    h.ok({ type: 'undo' });
    expect(matchOutcome(h.state)).toBeNull();
  });

  it('is not possible after the match is completed', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeMatch' });
    expect(h.err({ type: 'undo' })).toBe('MATCH_COMPLETED');
  });

  it('an undo marker is never itself undone', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    h.ok({ type: 'undo' });
    h.ok({ type: 'undo' });
    expect(h.bout.points).toHaveLength(0);
    expect(h.state.undoStack).toEqual([]);
  });

  it('resolves undone sets including derived events', () => {
    const h = new MatchHarness();
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' }); // seq 3 hansoku, seq 4 derived point
    h.ok({ type: 'undo' });
    expect([...undoneSeqs(h.events)].sort()).toEqual([3, 4]);
  });
});

describe('encho', () => {
  function tiedAtTime(rules = {}) {
    const h = new MatchHarness(rules);
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    h.ok({ type: 'startTimer' });
    h.advance(5 * MIN);
    h.ok({ type: 'expireTimer' });
    return h;
  }

  it('is only allowed when time has expired with tied points', () => {
    const h = new MatchHarness();
    expect(h.err({ type: 'startEncho' })).toBe('ENCHO_NOT_ALLOWED');
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'startTimer' });
    h.advance(5 * MIN);
    h.ok({ type: 'expireTimer' });
    expect(h.err({ type: 'startEncho' })).toBe('ENCHO_NOT_ALLOWED');
  });

  it('is allowed at 0-0', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(5 * MIN);
    h.ok({ type: 'expireTimer' });
    expect(matchOutcome(h.state)).toBeNull();
    h.ok({ type: 'startEncho' });
    expect(h.bout.phase).toBe('encho');
  });

  it('is not allowed when disabled by the division rules', () => {
    const h = tiedAtTime({ enchoEnabled: false });
    expect(h.err({ type: 'startEncho' })).toBe('ENCHO_NOT_ALLOWED');
    h.ok({ type: 'declareWinner', side: 'red', resultType: 'decision', reason: 'Hantei' });
  });

  it('defaults to a count-up timer and the first point wins', () => {
    const h = tiedAtTime();
    h.ok({ type: 'startEncho' });
    expect(h.bout.timer).toMatchObject({ mode: 'up', baseMs: 0, running: false });
    h.ok({ type: 'startTimer' });
    h.advance(95_000);
    expect(timerValueMs(h.bout.timer, h.now)).toBe(95_000);
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    expect(matchOutcome(h.state)).toEqual({ winner: 'white', resultType: 'encho', reason: null });
    expect(h.bout.points.at(-1)?.phase).toBe('encho');
  });

  it('carries hansoku over from regulation time', () => {
    const h = tiedAtTime();
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'startEncho' });
    h.ok({ type: 'hansoku', side: 'red' });
    expect(matchOutcome(h.state)).toEqual({ winner: 'white', resultType: 'encho', reason: null });
  });

  it('uses a countdown when the division limits encho time', () => {
    const h = tiedAtTime({ enchoTimeMs: 3 * MIN });
    h.ok({ type: 'startEncho' });
    expect(h.bout.timer).toMatchObject({ mode: 'down', baseMs: 3 * MIN });
    h.ok({ type: 'startTimer' });
    h.advance(3 * MIN);
    h.ok({ type: 'expireTimer' });
    expect(matchOutcome(h.state)).toBeNull();
    // Officials choose: another encho set, or hantei.
    expect(canStartEncho(h.state)).toBe(true);
    h.ok({ type: 'declareWinner', side: 'red', resultType: 'decision', reason: 'Hantei 3-0' });
    expect(matchOutcome(h.state)?.winner).toBe('red');
  });

  it('can only be started once', () => {
    const h = tiedAtTime();
    h.ok({ type: 'startEncho' });
    expect(h.err({ type: 'startEncho' })).toBe('ENCHO_NOT_ALLOWED');
  });

  it('plays a timed encho in sets until someone scores, but never with no time limit', () => {
    const h = tiedAtTime({ enchoTimeMs: MIN });
    h.ok({ type: 'startEncho' });
    h.ok({ type: 'startTimer' });
    h.advance(MIN);
    h.ok({ type: 'expireTimer' });
    expect(matchOutcome(h.state)).toBeNull();
    // Another minute.
    h.ok({ type: 'startEncho' });
    expect(timerValueMs(h.bout.timer, h.now)).toBe(MIN);
    h.ok({ type: 'startTimer' });
    h.advance(20_000);
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'white', resultType: 'encho' });
    expect(h.err({ type: 'startEncho' })).toBe('ENCHO_NOT_ALLOWED');

    const unlimited = tiedAtTime();
    unlimited.ok({ type: 'startEncho' });
    unlimited.ok({ type: 'startTimer' });
    unlimited.advance(5 * MIN);
    expect(unlimited.err({ type: 'startEncho' })).toBe('ENCHO_NOT_ALLOWED');
  });

  it('undoing encho restores regulation phase and expired time', () => {
    const h = tiedAtTime();
    h.ok({ type: 'startEncho' });
    h.ok({ type: 'undo' });
    expect(h.bout.phase).toBe('regulation');
    expect(h.bout.timeExpired).toBe(true);
    expect(canStartEncho(h.state)).toBe(true);
  });
});

describe('declaring and completing', () => {
  it('requires a reason to declare a winner', () => {
    const h = new MatchHarness();
    expect(
      h.err({ type: 'declareWinner', side: 'red', resultType: 'decision', reason: '  ' }),
    ).toBe('INVALID');
  });

  it('records forfeit with its reason', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(1_000);
    const events = h.ok({
      type: 'declareWinner',
      side: 'white',
      resultType: 'forfeit',
      reason: 'Red injured',
    });
    expect(events[0]!.type).toBe('timer_stopped');
    expect(matchOutcome(h.state)).toEqual({
      winner: 'white',
      resultType: 'forfeit',
      reason: 'Red injured',
    });
  });

  it('cannot complete without an outcome', () => {
    const h = new MatchHarness();
    expect(h.err({ type: 'completeMatch' })).toBe('NO_OUTCOME');
  });

  it('completes with a snapshot of the outcome and freezes the match', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'startTimer' });
    h.advance(5 * MIN);
    h.ok({ type: 'expireTimer' });
    const [completed] = h.ok({ type: 'completeMatch' });
    expect(completed).toMatchObject({
      type: 'match_completed',
      payload: { outcome: { winner: 'red', resultType: 'time' } },
    });
    expect(matchProgress(h.state)).toBe('completed');
    expect(h.err({ type: 'score', side: 'white', technique: 'men' })).toBe('MATCH_COMPLETED');
    expect(h.err({ type: 'startTimer' })).toBe('MATCH_COMPLETED');
  });

  it('admin result override takes precedence and works on unloaded matches', () => {
    const h = new MatchHarness({}, false);
    h.ok({
      type: 'adminSetResult',
      outcome: { winner: 'red', resultType: 'admin', reason: 'White did not show' },
      note: 'fusen',
    });
    expect(matchProgress(h.state)).toBe('completed');
    expect(matchOutcome(h.state)?.winner).toBe('red');
    expect(h.err({ type: 'load', rules: DEFAULT_RULES, courtId: 1 })).toBe('MATCH_COMPLETED');
  });
});

describe('event log integrity', () => {
  it('assigns consecutive seqs across batches', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' });
    expect(h.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('rejects out-of-order logs', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    expect(() => projectMatch([...h.events].reverse())).toThrow(/out of order/);
  });

  it('decide does not mutate the state it is given', () => {
    const state = initialMatchState();
    const frozen = JSON.parse(JSON.stringify(state));
    decide(state, { type: 'load', rules: DEFAULT_RULES, courtId: 1 }, 0);
    expect(state).toEqual(frozen);
  });
});

describe('admin player changes', () => {
  it('are logged before loading and leave scoring state untouched', () => {
    const h = new MatchHarness({}, false);
    const [e] = h.ok({
      type: 'adminSetPlayers',
      before: { red: 1, white: 2 },
      after: { red: 2, white: 1 },
      note: 'swap',
    });
    expect(e).toMatchObject({ type: 'admin_edit', payload: { kind: 'players_changed' } });
    expect(h.state.loaded).toBe(false);
    h.ok({ type: 'load', rules: DEFAULT_RULES, courtId: 1 });
    expect(h.state.undoStack).toEqual([]);
  });

  it('are refused once the match is loaded', () => {
    const h = new MatchHarness();
    expect(
      h.err({
        type: 'adminSetPlayers',
        before: { red: 1, white: 2 },
        after: { red: 2, white: 1 },
        note: '',
      }),
    ).toBe('MATCH_STARTED');
  });
});

describe('team matches', () => {
  const team = (rules: Partial<typeof DEFAULT_RULES> = {}, boutCount = 5) => {
    const h = new MatchHarness({}, false);
    h.ok({
      type: 'load',
      rules: { ...DEFAULT_RULES, matchTimeMs: 3 * MIN, enchoEnabled: false, ...rules },
      courtId: 1,
      format: 'team',
      boutCount,
    });
    return h;
  };
  const runOut = (h: MatchHarness) => {
    h.ok({ type: 'startTimer' });
    h.advance(h.state.rules.matchTimeMs);
    h.ok({ type: 'expireTimer' });
  };

  it('plays every bout in order with wins, hikiwake, a lead at time and hantei', () => {
    const h = team();
    expect(h.state.bouts).toHaveLength(5);
    expect(matchProgress(h.state)).toBe('ready');

    // Senpo: red ippon-gachi 2-0.
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'completeBout', draw: false });
    expect(h.state.activeBout).toBe(1);

    // Jiho: 1-1 at time, no encho → hikiwake without the operator choosing it.
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    runOut(h);
    expect(matchProgress(h.state)).toBe('in_progress');
    h.ok({ type: 'completeBout', draw: false });

    // Chuken: white leads 1-0 at time.
    h.ok({ type: 'score', side: 'white', technique: 'tsuki' });
    runOut(h);
    h.ok({ type: 'completeBout', draw: false });

    // Fukusho: 0-0, decided by hantei for white.
    runOut(h);
    h.ok({ type: 'declareWinner', side: 'white', resultType: 'decision', reason: 'Hantei 2-1' });
    h.ok({ type: 'completeBout', draw: false });

    // Taisho: red 2-0, the last bout stays active and finished.
    h.ok({ type: 'score', side: 'red', technique: 'do' });
    h.ok({ type: 'score', side: 'red', technique: 'do' });
    h.ok({ type: 'completeBout', draw: false });

    expect(h.state.bouts.map((b) => [b.result?.winner, b.result?.resultType])).toEqual([
      ['red', 'points'],
      [null, 'hikiwake'],
      ['white', 'time'],
      ['white', 'decision'],
      ['red', 'points'],
    ]);
    // Points stayed in the bout they were scored in.
    expect(h.state.bouts.map((b) => `${scoreOf(b, 'red')}-${scoreOf(b, 'white')}`)).toEqual([
      '2-0',
      '1-1',
      '0-1',
      '0-0',
      '2-0',
    ]);
    expect(h.state.activeBout).toBe(4);
    expect(matchProgress(h.state)).toBe('decided');
    expect(h.err({ type: 'score', side: 'white', technique: 'men' })).toBe('BOUT_COMPLETED');
    expect(h.err({ type: 'completeBout', draw: false })).toBe('BOUT_COMPLETED');
    // Wins 2–2, so ippon decides: red 2+1+2 = 5, white 1+1 = 2.
    expect(matchOutcome(h.state)).toEqual({
      winner: 'red',
      resultType: 'team',
      reason: 'Wins 2–2, ippon 5–2',
    });
    // The log replays to the same state.
    expect(projectMatch(h.events)).toEqual(h.state);
  });

  it('counts hansoku per bout, not across the team match', () => {
    const h = team();
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'hansoku', side: 'red' });
    expect(h.bout.hansoku.red).toBe(1);
    expect(scoreOf(h.bout, 'white')).toBe(0);
    h.ok({ type: 'hansoku', side: 'red' });
    expect(scoreOf(h.bout, 'white')).toBe(1);
  });

  it('only finishes a bout that has a result, or a tie at time as hikiwake', () => {
    const h = team({ enchoEnabled: true, enchoTimeMs: MIN });
    expect(h.err({ type: 'completeBout', draw: false })).toBe('NO_OUTCOME');
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'startTimer' });
    expect(h.err({ type: 'completeBout', draw: false })).toBe('TIMER_RUNNING');
    h.advance(3 * MIN);
    h.ok({ type: 'expireTimer' });
    // Red leads at time: not a draw.
    expect(h.err({ type: 'completeBout', draw: true })).toBe('INVALID');

    const tied = team({ enchoEnabled: true, enchoTimeMs: MIN });
    runOut(tied);
    // With encho allowed a 0-0 bout is not over by itself, but can be called hikiwake.
    expect(tied.err({ type: 'completeBout', draw: false })).toBe('NO_OUTCOME');
    expect(canStartEncho(tied.state)).toBe(true);
    tied.ok({ type: 'startEncho' });
    tied.ok({ type: 'startTimer' });
    tied.advance(MIN);
    tied.ok({ type: 'expireTimer' });
    // A 1-minute encho with no point: hikiwake (or hantei via declareWinner).
    tied.ok({ type: 'completeBout', draw: true });
    expect(tied.state.bouts[0]!.result).toEqual({
      winner: null,
      resultType: 'hikiwake',
      reason: null,
    });

    const encho = team({ enchoEnabled: true, enchoTimeMs: MIN });
    runOut(encho);
    encho.ok({ type: 'startEncho' });
    encho.ok({ type: 'score', side: 'white', technique: 'kote' });
    encho.ok({ type: 'completeBout', draw: false });
    expect(encho.state.bouts[0]!.result?.resultType).toBe('encho');
  });

  it('undoes across a bout boundary until the next bout has started', () => {
    const h = team();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'score', side: 'white', technique: 'do' });

    h.ok({ type: 'undo' }); // the point in bout 2
    expect(h.state.activeBout).toBe(1);
    expect(scoreOf(h.bout, 'white')).toBe(0);
    h.ok({ type: 'undo' }); // finishing bout 1
    expect(h.state.activeBout).toBe(0);
    expect(h.bout.result).toBeNull();
    h.ok({ type: 'undo' }); // red's second point: bout 1 is open again
    expect(scoreOf(h.bout, 'red')).toBe(1);

    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'startTimer' });
    expect(h.err({ type: 'undo' })).toBe('BOUT_STARTED');
    expect(h.state.bouts[0]!.result?.winner).toBe('red');
  });

  it('keeps individual matches to one bout', () => {
    const h = new MatchHarness();
    expect(h.state.bouts).toHaveLength(1);
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    expect(h.err({ type: 'completeBout', draw: false })).toBe('INVALID');
    expect(matchOutcome(h.state)?.winner).toBe('red');
  });

  // Finish the current bout with `side` winning 2-0 by men, or as a 0-0 hikiwake.
  const playBout = (h: MatchHarness, side: 'red' | 'white' | null) => {
    if (side) {
      h.ok({ type: 'score', side, technique: 'men' });
      h.ok({ type: 'score', side, technique: 'men' });
    } else {
      runOut(h);
    }
    h.ok({ type: 'completeBout', draw: false });
  };

  it('decides on bout wins first, even with fewer ippon', () => {
    const h = team({}, 3);
    playBout(h, 'white'); // white 2 ippon
    // Red wins two bouts 1-0 at time: 2 wins, 2 ippon against white's 1 win, 2 ippon.
    for (let i = 0; i < 2; i++) {
      h.ok({ type: 'score', side: 'red', technique: 'kote' });
      runOut(h);
      h.ok({ type: 'completeBout', draw: false });
    }
    expect(teamScore(h.state)).toEqual({
      red: { wins: 2, ippon: 2 },
      white: { wins: 1, ippon: 2 },
    });
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'red', reason: 'Wins 2–1' });
    expect(canStartDaihyosen(h.state)).toBe(false);
    h.ok({ type: 'completeMatch' });
    expect(h.state.finalOutcome?.resultType).toBe('team');
  });

  it('counts a forfeit win as full ippon', () => {
    const h = team({}, 3);
    playBout(h, 'red');
    h.ok({ type: 'declareWinner', side: 'white', resultType: 'forfeit', reason: 'Fusensho' });
    h.ok({ type: 'completeBout', draw: false });
    playBout(h, null);
    expect(teamScore(h.state)).toEqual({
      red: { wins: 1, ippon: 2 },
      white: { wins: 1, ippon: 2 },
    });
    expect(canStartDaihyosen(h.state)).toBe(true);
  });

  it('goes to a sudden-death daihyosen when wins and ippon are level', () => {
    const h = team({}, 3);
    playBout(h, 'red');
    playBout(h, null);
    expect(h.err({ type: 'startDaihyosen' })).toBe('INVALID');
    playBout(h, 'white');
    expect(matchOutcome(h.state)).toBeNull();
    expect(h.err({ type: 'completeMatch' })).toBe('NO_OUTCOME');

    h.ok({ type: 'startDaihyosen' });
    expect(h.state.bouts).toHaveLength(4);
    expect(h.state.activeBout).toBe(3);
    expect(h.bout.timer.mode).toBe('up'); // no time limit
    expect(h.err({ type: 'startDaihyosen' })).toBe('INVALID');

    // The first point wins, and it does not count toward the team's ippon.
    h.ok({ type: 'startTimer' });
    h.advance(90_000);
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    h.ok({ type: 'completeBout', draw: false });
    expect(teamScore(h.state).white.ippon).toBe(2);
    expect(matchOutcome(h.state)).toEqual({
      winner: 'white',
      resultType: 'team',
      reason: 'Daihyosen',
    });
    h.ok({ type: 'completeMatch' });
    expect(matchProgress(h.state)).toBe('completed');
    expect(projectMatch(h.events)).toEqual(h.state);
  });

  it('lets a level pool match end in hikiwake, or still go to a daihyosen', () => {
    const level = () => {
      const h = team({ teamDrawAllowed: true }, 3);
      playBout(h, 'red');
      playBout(h, null);
      playBout(h, 'white');
      return h;
    };
    const h = level();
    expect(matchOutcome(h.state)).toEqual({
      winner: null,
      resultType: 'hikiwake',
      reason: 'Wins 1–1, ippon 2–2',
    });
    expect(canStartDaihyosen(h.state)).toBe(true);
    h.ok({ type: 'completeMatch' });
    expect(h.state.finalOutcome?.winner).toBeNull();
    expect(projectMatch(h.events)).toEqual(h.state);

    // The officials may call a daihyosen instead; then it must have a winner.
    const d = level();
    d.ok({ type: 'startDaihyosen' });
    expect(matchOutcome(d.state)).toBeNull();
    expect(d.err({ type: 'completeMatch' })).toBe('NO_OUTCOME');

    // Outside a pool a level team match never ends drawn.
    const k = team({}, 1);
    playBout(k, null);
    expect(k.err({ type: 'completeMatch' })).toBe('NO_OUTCOME');
  });

  it('undoes the daihyosen back to the level result', () => {
    const h = team({}, 1);
    playBout(h, null);
    h.ok({ type: 'startDaihyosen' });
    h.ok({ type: 'undo' });
    expect(h.state.bouts).toHaveLength(1);
    expect(canStartDaihyosen(h.state)).toBe(true);
  });

  const member = (playerId: number, name: string) => ({ playerId, name, rank: null });
  const withLineup = (red: (string | null)[], white: (string | null)[]) => {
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

  it('gives fusensho for empty positions and skips those bouts', () => {
    // Red has no jiho; nobody fights chuken.
    const h = withLineup(['A', null, null, 'D', 'E'], ['V', 'W', null, 'Y', 'Z']);
    expect(h.state.lineup?.red[3]?.name).toBe('D');
    expect(h.state.bouts.map((b) => b.result?.resultType ?? null)).toEqual([
      null,
      'forfeit',
      'hikiwake',
      null,
      null,
    ]);
    expect(h.state.bouts[1]!.result?.winner).toBe('white');
    expect(h.state.activeBout).toBe(0);

    playBout(h, 'red');
    expect(h.state.activeBout).toBe(3); // jiho and chuken are skipped
    // Undo reopens senpo even though the bout before fukusho is a fusensho.
    h.ok({ type: 'undo' });
    expect(h.state.activeBout).toBe(0);
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'startTimer' });
    expect(h.err({ type: 'undo' })).toBe('BOUT_STARTED');

    // The fusensho counts as a full 2-0 win for white.
    expect(teamScore(h.state).white).toEqual({ wins: 1, ippon: 2 });
  });

  it('starts at the first fought bout when the first positions are empty', () => {
    const h = withLineup([null, 'B', 'C'], ['X', 'Y', 'Z']);
    expect(h.state.activeBout).toBe(1);
  });

  it('records the daihyosen representatives from the lineup', () => {
    const h = withLineup(['A', 'B', 'C'], ['X', 'Y', 'Z']);
    playBout(h, 'red');
    playBout(h, 'white');
    playBout(h, null);
    expect(h.err({ type: 'startDaihyosen', red: 1, white: 5 })).toBe('INVALID');
    h.ok({ type: 'startDaihyosen', red: 2, white: 0 });
    expect(h.bout.representatives).toEqual({ red: member(12, 'C'), white: member(20, 'X') });
  });

  it('corrects who fought after the match: names change, points and results stay put', () => {
    const h = withLineup(['A', 'B', 'C'], ['X', 'Y', 'Z']);
    playBout(h, 'red');
    playBout(h, 'white');
    playBout(h, null);
    h.ok({ type: 'startDaihyosen', red: 2, white: 0 });
    const ids = { red: [10, 11, 12], white: [20, 21, 22] };
    // Red's senpo was really S (a substitute) and its chuken and jiho swapped places.
    const after = { red: [30, 12, 11], white: ids.white };
    const lineup = {
      red: [member(30, 'S'), member(12, 'C'), member(11, 'B')],
      white: h.state.lineup!.white,
    };
    h.ok({ type: 'adminCorrectLineup', before: ids, after, lineup, note: 'From the sheet' });
    expect(h.state.lineup?.red.map((m) => m?.name)).toEqual(['S', 'C', 'B']);
    const points = (i: number) => h.state.bouts[i]!.points.map((p) => p.side);
    expect(points(0)).toEqual(['red', 'red']);
    expect(points(1)).toEqual(['white', 'white']);
    expect(h.state.bouts.map((b) => b.result?.winner ?? null)).toEqual([
      'red',
      'white',
      null,
      null,
    ]);
    // The daihyosen representative was sent from chuken, now B.
    expect(h.bout.representatives?.red).toEqual(member(11, 'B'));
    const names: Record<number, string> = { 10: 'A', 11: 'B', 12: 'C', 30: 'S' };
    const c = matchChanges(h.events, {
      personName: (id) => names[id] ?? null,
      entryName: () => null,
    });
    expect(c.replaced.red).toEqual(['A', 'B', 'C']);
    expect(c.notes).toEqual([
      { by: 'admin', what: 'Lineup corrected', reasons: ['From the sheet'] },
    ]);
    // Only a match played on a court has a lineup to correct.
    const waiting = new MatchHarness({}, false);
    expect(waiting.err({ type: 'adminCorrectLineup', before: ids, after, lineup, note: 'x' })).toBe(
      'NOT_LOADED',
    );
  });
});
