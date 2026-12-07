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
import type { Lineup, LineupMember, Side } from '../domain/types.js';
import { initialMatchState, newBout, type BoutState, type MatchState } from './state.js';

/**
 * Seqs that are no longer in effect: targets of `event_undone` and points or hansoku
 * removed by an admin score correction, plus every derived event whose cause was undone
 * (e.g. the point awarded by an undone hansoku).
 */
export function undoneSeqs(events: readonly MatchEvent[]): Set<number> {
  const undone = new Set<number>();
  for (const e of events) {
    if (e.type === 'event_undone') undone.add(e.payload.targetSeq);
    if (e.type === 'admin_edit' && e.payload.kind === 'score_corrected') {
      for (const seq of e.payload.removed) undone.add(seq);
    }
  }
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

/** Points in scoring order, with the point an admin corrected to be the first at the head. */
function withFirst(b: BoutState): BoutState {
  if (b.firstSeq == null || b.points[0]?.seq === b.firstSeq) return b;
  const isFirst = (p: { seq: number }) => p.seq === b.firstSeq;
  return { ...b, points: [...b.points.filter(isFirst), ...b.points.filter((p) => !isFirst(p))] };
}

/** The first unfinished bout after `after`; otherwise `after` (or the last bout). */
function nextOpenBout(bouts: readonly BoutState[], after: number): number {
  const i = bouts.findIndex((b, idx) => idx > after && b.result == null);
  return i >= 0 ? i : Math.max(0, Math.min(after, bouts.length - 1));
}

/** Apply one in-effect event. Pure; events are assumed to have passed `decide`. */
export function applyEvent(state: MatchState, e: MatchEvent): MatchState {
  const next = UNDOABLE_EVENT_TYPES.has(e.type)
    ? { ...state, undoStack: [...state.undoStack, e.seq] }
    : state;
  const bout = (fn: (b: BoutState) => BoutState) => updateBout(next, e.boutIndex, fn);

  switch (e.type) {
    case 'match_loaded': {
      if (next.loaded) return next;
      const { rules, lineup, boutCount, format } = e.payload;
      // An empty position is not fought: fusensho to the side that has a player, or
      // hikiwake when both are empty.
      const bouts = Array.from({ length: boutCount }, (_, i): BoutState => {
        const b = newBout(rules);
        if (!lineup) return b;
        const red = lineup.red[i] ?? null;
        const white = lineup.white[i] ?? null;
        if (red && white) return b;
        const result: BoutState['result'] =
          !red && !white
            ? { winner: null, resultType: 'hikiwake', reason: null }
            : { winner: red ? 'red' : 'white', resultType: 'forfeit', reason: 'Fusensho' };
        return { ...b, result };
      });
      return {
        ...next,
        loaded: true,
        format,
        lineup,
        rules,
        bouts,
        activeBout: nextOpenBout(bouts, -1),
      };
    }

    // Back in the queue: everything scored so far stops counting; a reload starts clean.
    case 'match_unloaded':
      return initialMatchState();

    case 'point_scored':
      return bout((b) =>
        withFirst({
          ...b,
          points: [
            ...b.points,
            {
              seq: e.seq,
              side: e.payload.side,
              kind: e.payload.technique,
              phase: b.phase,
              at: e.at,
            },
          ],
        }),
      );

    case 'hansoku_point':
      return bout((b) =>
        withFirst({
          ...b,
          points: [
            ...b.points,
            { seq: e.seq, side: e.payload.side, kind: 'hansoku', phase: b.phase, at: e.at },
          ],
        }),
      );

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
      // After the last open bout, that bout stays active, finished, until the team
      // result is confirmed.
      return { ...done, activeBout: nextOpenBout(done.bouts, e.boutIndex) };
    }

    case 'daihyosen_started': {
      const member = (side: 'red' | 'white') => {
        const pos = e.payload[side];
        return pos === null ? null : (next.lineup?.[side][pos] ?? null);
      };
      return {
        ...next,
        bouts: [
          ...next.bouts,
          {
            ...newBout(next.rules),
            phase: 'encho',
            timer: countupTimer(),
            daihyosen: true,
            representatives: { red: member('red'), white: member('white') },
          },
        ],
        activeBout: next.bouts.length,
      };
    }

    case 'match_completed':
      return { ...next, completed: true, finalOutcome: e.payload.outcome };

    case 'admin_edit': {
      const p = e.payload;
      if (p.kind === 'set_result') return { ...next, completed: true, override: p.outcome };
      if (p.kind === 'lineup_changed')
        return p.lineup && next.loaded ? relineup(next, p.lineup) : next;
      if (p.kind !== 'score_corrected') return next;
      const first = p.first;
      const reordered = first ? bout((b) => withFirst({ ...b, firstSeq: first })) : next;
      const corrected = p.result
        ? updateBout(reordered, e.boutIndex, (b) => ({ ...b, result: p.result }))
        : reordered;
      return p.outcome ? { ...corrected, finalOutcome: p.outcome } : corrected;
    }

    case 'event_undone':
      return next;
  }
}

/**
 * A corrected lineup: names change, while points and results stay with their position. A
 * daihyosen representative follows their position too.
 */
function relineup(state: MatchState, lineup: Lineup): MatchState {
  const was = state.lineup;
  const moved = (side: Side, m: LineupMember | null) => {
    const pos = m ? (was?.[side].findIndex((x) => x?.playerId === m.playerId) ?? -1) : -1;
    return pos < 0 ? m : (lineup[side][pos] ?? null);
  };
  const bouts = state.bouts.map((b) =>
    b.representatives
      ? {
          ...b,
          representatives: {
            red: moved('red', b.representatives.red),
            white: moved('white', b.representatives.white),
          },
        }
      : b,
  );
  return { ...state, lineup, bouts };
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
