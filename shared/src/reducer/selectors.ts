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
export const isDecisive = (outcome: BoutResult | null): boolean =>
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

/** The match result: a winner, or hikiwake for a drawn team match in a pool. */
export function matchOutcome(state: MatchState): BoutResult | null {
  if (state.override) return state.override;
  if (state.finalOutcome) return state.finalOutcome;
  // A team match's result comes from all its bouts, not the bout on the mat.
  if (state.format === 'team') return teamOutcome(state);
  const bout = activeBout(state);
  return bout ? boutOutcome(bout, state.rules) : null;
}

export interface TeamTally {
  wins: number;
  ippon: number;
}

/**
 * Bout wins and ippon per team over the regular bouts (not the daihyosen). A win by
 * forfeit (fusensho, kiken) counts as a full win: `pointsToWin` ippon.
 */
export function teamScore(state: MatchState): Record<Side, TeamTally> {
  const tally = { red: { wins: 0, ippon: 0 }, white: { wins: 0, ippon: 0 } };
  for (const b of state.bouts) {
    if (b.daihyosen) continue;
    for (const side of ['red', 'white'] as const) tally[side].ippon += scoreOf(b, side);
    const w = b.result?.winner;
    if (!b.result || !w) continue;
    tally[w].wins++;
    if (b.result.resultType === 'forfeit') {
      tally[w].ippon += Math.max(0, state.rules.pointsToWin - scoreOf(b, w));
    }
  }
  return tally;
}

const regularBouts = (state: MatchState) => state.bouts.filter((b) => !b.daihyosen);

/** Every regular bout finished, and the teams level on wins and ippon. */
const isLevel = (state: MatchState): boolean => {
  if (!regularBouts(state).every(isBoutFinished)) return false;
  const s = teamScore(state);
  return s.red.wins === s.white.wins && s.red.ippon === s.white.ippon;
};

/**
 * Team result: more bout wins, then more ippon, then the daihyosen winner. Level teams
 * draw (hikiwake) when the rules allow it, unless a daihyosen was started anyway.
 */
export function teamOutcome(state: MatchState): BoutResult | null {
  if (!regularBouts(state).every(isBoutFinished)) return null;
  const { red, white } = teamScore(state);
  const wins = `Wins ${red.wins}–${white.wins}`;
  if (red.wins !== white.wins) {
    return { winner: red.wins > white.wins ? 'red' : 'white', resultType: 'team', reason: wins };
  }
  if (red.ippon !== white.ippon) {
    return {
      winner: red.ippon > white.ippon ? 'red' : 'white',
      resultType: 'team',
      reason: `${wins}, ippon ${red.ippon}–${white.ippon}`,
    };
  }
  const d = state.bouts.find((b) => b.daihyosen);
  if (!d && state.rules.teamDrawAllowed) {
    return {
      winner: null,
      resultType: 'hikiwake',
      reason: `${wins}, ippon ${red.ippon}–${white.ippon}`,
    };
  }
  const w = d?.result?.winner;
  return w ? { winner: w, resultType: 'team', reason: 'Daihyosen' } : null;
}

export function canStartDaihyosen(state: MatchState): boolean {
  if (state.format !== 'team' || state.completed || state.override) return false;
  return isLevel(state) && !state.bouts.some((b) => b.daihyosen);
}

export function canStartEncho(state: MatchState): boolean {
  const bout = activeBout(state);
  if (!bout || state.completed || state.override || !state.rules.enchoEnabled) return false;
  if (isBoutFinished(bout)) return false;
  // Regulation ended level, or a timed encho ran out with no point: encho is played in
  // sets (e.g. 1 minute at a time) until someone scores.
  return (
    bout.timeExpired &&
    bout.timer.mode === 'down' &&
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
