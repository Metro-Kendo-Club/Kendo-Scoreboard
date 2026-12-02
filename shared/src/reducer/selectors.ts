import type { RulesConfig } from '../domain/rules.js';
import type { BoutResult, Outcome, Side } from '../domain/types.js';
import { timerValueMs } from '../timer/timer.js';
import type { BoutState, MatchState } from './state.js';

export const scoreOf = (bout: BoutState, side: Side): number =>
  bout.points.reduce((n, p) => (p.side === side ? n + 1 : n), 0);

/** The outcome the bout's state implies right now, before operator confirmation. */
export function boutOutcome(bout: BoutState, rules: RulesConfig): Outcome | null {
  if (bout.declared) return bout.declared;

  if (bout.phase === 'encho') {
    const first = bout.points.find((p) => p.phase === 'encho');
    if (first) return { winner: first.side, resultType: 'encho', reason: null };
  }

  const red = scoreOf(bout, 'red');
  const white = scoreOf(bout, 'white');
  if (red >= rules.pointsToWin) return { winner: 'red', resultType: 'points', reason: null };
  if (white >= rules.pointsToWin) return { winner: 'white', resultType: 'points', reason: null };

  if (bout.timeExpired && red !== white) {
    return { winner: red > white ? 'red' : 'white', resultType: 'time', reason: null };
  }
  return null;
}

/**
 * A decisive outcome ends scoring. A lead at time expiry is not decisive: a point
 * awarded at the buzzer can still be entered and may tie the match.
 */
export const isDecisive = (outcome: Outcome | null): boolean =>
  outcome !== null && outcome.resultType !== 'time';

export const activeBout = (state: MatchState): BoutState | null =>
  state.bouts[state.activeBout] ?? null;

const isTied = (bout: BoutState) => scoreOf(bout, 'red') === scoreOf(bout, 'white');

export const HIKIWAKE: BoutResult = { winner: null, resultType: 'hikiwake', reason: null };

/** Whether `bout_completed` has closed the bout (team matches only). */
export const isBoutFinished = (bout: BoutState): boolean => bout.result != null;

/**
 * Team bouts: the recorded result, or the one the bout implies now. A tie when regulation
 * time is up and encho is not allowed is hikiwake.
 */
export function boutResult(bout: BoutState, rules: RulesConfig): BoutResult | null {
  if (bout.result) return bout.result;
  const outcome = boutOutcome(bout, rules);
  if (outcome) return outcome;
  if (bout.timeExpired && bout.phase === 'regulation' && !rules.enchoEnabled && isTied(bout)) {
    return HIKIWAKE;
  }
  return null;
}

/**
 * A tied team bout whose time is up may be finished as hikiwake even when encho is
 * allowed, e.g. when the event only runs encho in some bouts.
 */
export function canDrawBout(state: MatchState): boolean {
  const bout = activeBout(state);
  if (!bout || state.format !== 'team' || state.completed || state.override) return false;
  return (
    !isBoutFinished(bout) &&
    bout.timeExpired &&
    !bout.timer.running &&
    !bout.declared &&
    isTied(bout)
  );
}

export function matchOutcome(state: MatchState): Outcome | null {
  if (state.override) return state.override;
  if (state.finalOutcome) return state.finalOutcome;
  // A team match's result comes from all its bouts, not the bout on the mat.
  if (state.format === 'team') return null;
  const bout = activeBout(state);
  return bout ? boutOutcome(bout, state.rules) : null;
}

export function canStartEncho(state: MatchState): boolean {
  const bout = activeBout(state);
  if (!bout || state.completed || state.override || !state.rules.enchoEnabled) return false;
  if (isBoutFinished(bout)) return false;
  return (
    bout.phase === 'regulation' &&
    bout.timeExpired &&
    !bout.declared &&
    scoreOf(bout, 'red') === scoreOf(bout, 'white')
  );
}

export type MatchProgress = 'not_loaded' | 'ready' | 'in_progress' | 'decided' | 'completed';

export function matchProgress(state: MatchState): MatchProgress {
  if (state.completed || state.override) return 'completed';
  const bout = activeBout(state);
  if (!state.loaded || !bout) return 'not_loaded';
  if (state.format === 'team') {
    if (isBoutFinished(bout)) return 'decided';
    return state.bouts.some((b) => b.started) ? 'in_progress' : 'ready';
  }
  if (isDecisive(boutOutcome(bout, state.rules))) return 'decided';
  return bout.started ? 'in_progress' : 'ready';
}

export const timeOf = (state: MatchState, now: number): number => {
  const bout = activeBout(state);
  return bout ? timerValueMs(bout.timer, now) : 0;
};
