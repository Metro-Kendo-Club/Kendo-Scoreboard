import { UNDOABLE_EVENT_TYPES, type MatchEvent } from '../events/events.js';
import {
  adjustTimer,
  countdownTimer,
  countupTimer,
  isTimerAtZero,
  setTimerValue,
  startTimer,
  stopTimer,
} from '../timer/timer.js';
import { initialMatchState, newBout, type BoutState, type MatchState } from './state.js';

/**
 * Seqs that are no longer in effect: targets of `event_undone`, plus every derived
 * event whose cause was undone (e.g. the point awarded by an undone hansoku).
 */
export function undoneSeqs(events: readonly MatchEvent[]): Set<number> {
  const undone = new Set<number>();
  for (const e of events) if (e.type === 'event_undone') undone.add(e.payload.targetSeq);
  // Derived events always follow their cause, so one ordered pass resolves chains.
  for (const e of events) {
    if (e.causedBySeq !== null && undone.has(e.causedBySeq)) undone.add(e.seq);
  }
  return undone;
}

function updateBout(state: MatchState, index: number, fn: (b: BoutState) => BoutState): MatchState {
  const bout = state.bouts[index];
  if (!bout) return state;
  const bouts = state.bouts.slice();
  bouts[index] = fn(bout);
  return { ...state, bouts };
}

/** Apply one in-effect event. Pure; events are assumed to have passed `decide`. */
export function applyEvent(state: MatchState, e: MatchEvent): MatchState {
  const next = UNDOABLE_EVENT_TYPES.has(e.type)
    ? { ...state, undoStack: [...state.undoStack, e.seq] }
    : state;
  const bout = (fn: (b: BoutState) => BoutState) => updateBout(next, e.boutIndex, fn);

  switch (e.type) {
    case 'match_loaded':
      if (next.loaded) return next;
      return {
        ...next,
        loaded: true,
        format: e.payload.format,
        rules: e.payload.rules,
        bouts: Array.from({ length: e.payload.boutCount }, () => newBout(e.payload.rules)),
        activeBout: 0,
      };

    case 'point_scored':
      return bout((b) => ({
        ...b,
        points: [
          ...b.points,
          { seq: e.seq, side: e.payload.side, kind: e.payload.technique, phase: b.phase, at: e.at },
        ],
      }));

    case 'hansoku_point':
      return bout((b) => ({
        ...b,
        points: [
          ...b.points,
          { seq: e.seq, side: e.payload.side, kind: 'hansoku', phase: b.phase, at: e.at },
        ],
      }));

    case 'hansoku_given':
      return bout((b) => ({
        ...b,
        hansoku: { ...b.hansoku, [e.payload.side]: b.hansoku[e.payload.side] + 1 },
      }));

    case 'timer_started':
      return bout((b) => {
        const timer = startTimer(b.timer, e.at);
        return timer === b.timer ? b : { ...b, timer, started: true };
      });

    case 'timer_stopped':
      return bout((b) => {
        const timer = stopTimer(b.timer, e.at);
        return { ...b, timer, timeExpired: b.timeExpired || isTimerAtZero(timer, e.at) };
      });

    case 'timer_expired':
      return bout((b) =>
        b.timer.mode === 'down'
          ? {
              ...b,
              timer: { ...b.timer, running: false, startedAt: null, baseMs: 0 },
              timeExpired: true,
            }
          : b,
      );

    case 'time_adjusted':
      return bout((b) => {
        const timer = adjustTimer(b.timer, e.at, e.payload.deltaMs);
        return { ...b, timer, timeExpired: isTimerAtZero(timer, e.at) };
      });

    case 'time_set':
      return bout((b) => {
        const timer = setTimerValue(b.timer, e.at, e.payload.ms);
        return { ...b, timer, timeExpired: isTimerAtZero(timer, e.at) };
      });

    case 'encho_started':
      return bout((b) => ({
        ...b,
        phase: 'encho',
        timer:
          next.rules.enchoTimeMs === null ? countupTimer() : countdownTimer(next.rules.enchoTimeMs),
        timeExpired: false,
      }));

    case 'winner_declared':
      return bout((b) => ({
        ...b,
        declared: {
          winner: e.payload.side,
          resultType: e.payload.resultType,
          reason: e.payload.reason,
        },
      }));

    case 'bout_completed': {
      const done = bout((b) => ({ ...b, result: e.payload.result, resultSeq: e.seq }));
      // The last bout stays active, finished, until the team result is confirmed.
      return { ...done, activeBout: Math.min(e.boutIndex + 1, done.bouts.length - 1) };
    }

    case 'daihyosen_started':
      return {
        ...next,
        bouts: [
          ...next.bouts,
          { ...newBout(next.rules), phase: 'encho', timer: countupTimer(), daihyosen: true },
        ],
        activeBout: next.bouts.length,
      };

    case 'match_completed':
      return { ...next, completed: true, finalOutcome: e.payload.outcome };

    case 'admin_edit':
      return e.payload.kind === 'set_result'
        ? { ...next, completed: true, override: e.payload.outcome }
        : next;

    case 'event_undone':
      return next;
  }
}

/** Derive current match state by replaying the full event log (ordered by seq). */
export function projectMatch(events: readonly MatchEvent[]): MatchState {
  const undone = undoneSeqs(events);
  let state = initialMatchState();
  let prevSeq = 0;
  for (const e of events) {
    if (e.seq <= prevSeq) throw new Error(`Events out of order: seq ${e.seq} after ${prevSeq}`);
    prevSeq = e.seq;
    if (e.type !== 'event_undone' && !undone.has(e.seq)) state = applyEvent(state, e);
  }
  return { ...state, lastSeq: prevSeq };
}
