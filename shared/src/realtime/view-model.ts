import type { Outcome, Phase, PointKind, Side } from '../domain/types.js';
import {
  activeBout,
  canStartEncho,
  isBoutFinished,
  isDecisive,
  matchOutcome,
  matchProgress,
  scoreOf,
  type MatchProgress,
} from '../reducer/selectors.js';
import { timerValueMs, type TimerMode } from '../timer/timer.js';
import { POINT_SYMBOLS, RESULT_LABELS, formatClock } from './labels.js';
import type { CompetitorInfo, CourtSnapshot, MatchSummary } from './protocol.js';

export interface PointView {
  seq: number;
  kind: PointKind;
  symbol: string;
  phase: Phase;
}

export interface SideView {
  side: Side;
  competitor: CompetitorInfo | null;
  points: PointView[];
  score: number;
  hansoku: number;
  isWinner: boolean;
}

/** Everything a screen renders for the loaded match, derived purely from server state. */
export interface MatchView {
  match: MatchSummary;
  progress: MatchProgress;
  phase: Phase;
  timerMs: number;
  timerText: string;
  timerMode: TimerMode;
  timerRunning: boolean;
  timeExpired: boolean;
  matchTimeMs: number;
  red: SideView;
  white: SideView;
  outcome: Outcome | null;
  outcomeText: string | null;
  completed: boolean;
  canScore: boolean;
  canStartTimer: boolean;
  canUndo: boolean;
  canStartEncho: boolean;
  canDeclare: boolean;
  canComplete: boolean;
}

export function sideName(side: Side): string {
  return side === 'red' ? 'Red' : 'White';
}

export function describeOutcome(outcome: Outcome, competitor: CompetitorInfo | null): string {
  const who = competitor?.name ?? sideName(outcome.winner);
  const how = RESULT_LABELS[outcome.resultType];
  return outcome.reason ? `${who} wins — ${how} (${outcome.reason})` : `${who} wins — ${how}`;
}

export function matchView(snapshot: CourtSnapshot, serverNow: number): MatchView | null {
  const current = snapshot.current;
  if (!current) return null;
  const { state, match } = current;
  const bout = activeBout(state);
  if (!bout) return null;

  const outcome = matchOutcome(state);
  const completed = state.completed || state.override !== null;
  // A finished bout (team matches) takes no more scoring, like a decided match.
  const decisive = isDecisive(outcome) || isBoutFinished(bout);
  const timerMs = timerValueMs(bout.timer, serverNow);

  const sideView = (side: Side): SideView => ({
    side,
    competitor: match[side],
    points: bout.points
      .filter((p) => p.side === side)
      .map((p) => ({ seq: p.seq, kind: p.kind, symbol: POINT_SYMBOLS[p.kind], phase: p.phase })),
    score: scoreOf(bout, side),
    hansoku: bout.hansoku[side],
    isWinner: outcome?.winner === side && (decisive || completed || outcome.resultType === 'time'),
  });

  const red = sideView('red');
  const white = sideView('white');

  return {
    match,
    progress: matchProgress(state),
    phase: bout.phase,
    timerMs,
    timerText: formatClock(timerMs, bout.timer.mode),
    timerMode: bout.timer.mode,
    timerRunning: bout.timer.running,
    timeExpired: bout.timeExpired,
    matchTimeMs: state.rules.matchTimeMs,
    red,
    white,
    outcome,
    outcomeText: outcome ? describeOutcome(outcome, match[outcome.winner]) : null,
    completed,
    canScore: !completed && !decisive,
    canStartTimer:
      !completed && !decisive && !bout.timer.running && (bout.timer.mode === 'up' || timerMs > 0),
    canUndo: !completed && state.undoStack.length > 0,
    canStartEncho: canStartEncho(state),
    canDeclare: !completed && !decisive,
    canComplete: !completed && outcome !== null,
  };
}

/** The first queued match, for "next match" on idle screens. */
export const nextQueued = (snapshot: CourtSnapshot): MatchSummary | null =>
  snapshot.queue[0] ?? null;
