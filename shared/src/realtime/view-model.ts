import {
  positionLabel,
  teamPositions,
  type BoutResult,
  type LineupMember,
  type Phase,
  type PointKind,
  type Side,
} from '../domain/types.js';
import {
  activeBout,
  boutOutcome,
  boutResult,
  canDrawBout,
  canStartDaihyosen,
  canStartEncho,
  isBoutFinished,
  isDecisive,
  matchOutcome,
  matchProgress,
  scoreOf,
  teamScore,
  type MatchProgress,
  type TeamTally,
} from '../reducer/selectors.js';
import type { BoutState, MatchState } from '../reducer/state.js';
import { timerValueMs, type TimerMode } from '../timer/timer.js';
import { POINT_SYMBOLS, RESULT_LABELS, formatClock } from './labels.js';
import type { CompetitorInfo, CourtSnapshot, MatchSummary } from './protocol.js';

export interface PointView {
  seq: number;
  kind: PointKind;
  symbol: string;
  phase: Phase;
  /** The first point of the bout by either side: the only one circled on the scoreboard. */
  first: boolean;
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
  outcome: BoutResult | null;
  outcomeText: string | null;
  completed: boolean;
  canScore: boolean;
  canStartTimer: boolean;
  canUndo: boolean;
  canStartEncho: boolean;
  canDeclare: boolean;
  canComplete: boolean;
  /** Team matches only. */
  team: TeamView | null;
}

/** One row of a team scoresheet: a position, or the daihyosen. */
export interface BoutRowView {
  index: number;
  label: string;
  red: LineupMember | null;
  white: LineupMember | null;
  points: Record<Side, PointView[]>;
  hansoku: Record<Side, number>;
  /** Recorded once the bout is finished. */
  result: BoutResult | null;
  /** Short mark for how the bout ended, as on the paper sheet: E, Hantei, ×... */
  endMark: string | null;
  active: boolean;
  /** The bout went to encho. */
  encho: boolean;
  /** Empty circles per side, as on the paper sheet: the fusensho winner's ippon. */
  fusensho: Record<Side, number>;
}

export interface TeamView {
  rows: BoutRowView[];
  tally: Record<Side, TeamTally>;
  /** The active bout's row. */
  current: BoutRowView;
  /** What finishing the active bout would record, e.g. "Senpo: Tanaka wins — Points". */
  boutResultText: string | null;
  canFinishBout: boolean;
  canDrawBout: boolean;
  canStartDaihyosen: boolean;
  /** Members either team may send to the daihyosen, by lineup position. */
  members: Record<Side, { position: number; member: LineupMember }[]>;
}
export function sideName(side: Side): string {
  return side === 'red' ? 'Red' : 'White';
}

/** "Tanaka wins — Points", or "Hikiwake (Wins 2–2, ippon 4–4)" for a drawn team match. */
export function describeOutcome(
  outcome: BoutResult,
  competitor: Pick<CompetitorInfo, 'name'> | null,
): string {
  if (outcome.winner === null) {
    return outcome.reason ? `Hikiwake (${outcome.reason})` : 'Hikiwake';
  }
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
  const decisive =
    isDecisive(outcome) || isDecisive(boutOutcome(bout, state.rules)) || isBoutFinished(bout);
  const timerMs = timerValueMs(bout.timer, serverNow);

  const sideView = (side: Side): SideView => ({
    side,
    competitor: match[side],
    points: pointViews(bout, side),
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
    outcomeText: outcome
      ? describeOutcome(outcome, outcome.winner ? match[outcome.winner] : null)
      : null,
    completed,
    canScore: !completed && !decisive,
    canStartTimer:
      !completed && !decisive && !bout.timer.running && (bout.timer.mode === 'up' || timerMs > 0),
    canUndo: !completed && state.undoStack.length > 0,
    canStartEncho: canStartEncho(state),
    canDeclare: !completed && !decisive,
    canComplete: !completed && outcome !== null,
    team: state.format === 'team' ? teamView(state, bout, completed) : null,
  };
}

/** How a finished bout ended, as marked on the scoresheet. */
export function endMark(result: BoutResult): string {
  switch (result.resultType) {
    case 'hikiwake':
      return '×';
    case 'encho':
      return 'E';
    case 'decision':
      return 'Hantei';
    case 'forfeit':
      return result.reason === 'Fusensho' ? 'Fusensho' : 'Kiken';
    default:
      return '✓';
  }
}

/** Empty circles per side for a fusensho, as on the paper sheet: the winner's `pointsToWin` ippon. */
export function fusenshoCircles(bout: BoutState, pointsToWin: number): Record<Side, number> {
  const w = bout.result?.reason === 'Fusensho' ? bout.result.winner : null;
  return { red: w === 'red' ? pointsToWin : 0, white: w === 'white' ? pointsToWin : 0 };
}

/** A side's points in order. `bout.points` is chronological, so its head is the first point. */
const pointViews = (bout: BoutState, side: Side): PointView[] => {
  const firstSeq = bout.points[0]?.seq;
  return bout.points
    .filter((p) => p.side === side)
    .map((p) => ({
      seq: p.seq,
      kind: p.kind,
      symbol: POINT_SYMBOLS[p.kind],
      phase: p.phase,
      first: p.seq === firstSeq,
    }));
};

function teamView(state: MatchState, bout: BoutState, completed: boolean): TeamView {
  const regular = state.bouts.filter((b) => !b.daihyosen).length;
  const labels = regular === 3 || regular === 5 ? teamPositions(regular).map(positionLabel) : [];
  const toRow = (b: BoutState, i: number): BoutRowView => {
    const result = b.result ?? null;
    return {
      index: i,
      label: b.daihyosen ? 'Daihyosen' : (labels[i] ?? `Bout ${i + 1}`),
      red: b.daihyosen ? (b.representatives?.red ?? null) : (state.lineup?.red[i] ?? null),
      white: b.daihyosen ? (b.representatives?.white ?? null) : (state.lineup?.white[i] ?? null),
      points: { red: pointViews(b, 'red'), white: pointViews(b, 'white') },
      hansoku: b.hansoku,
      result,
      endMark: result ? endMark(result) : null,
      active: !completed && i === state.activeBout,
      encho: !b.daihyosen && b.phase === 'encho',
      fusensho: fusenshoCircles(b, state.rules.pointsToWin),
    };
  };
  const rows = state.bouts.map(toRow);
  const current = toRow(bout, state.activeBout);
  const pending = isBoutFinished(bout) ? null : boutResult(bout, state.rules);
  const members = (side: Side) =>
    (state.lineup?.[side] ?? []).flatMap((member, position) =>
      member ? [{ position, member }] : [],
    );
  return {
    rows,
    tally: teamScore(state),
    current,
    boutResultText: pending ? `${current.label}: ${describeBout(pending, current)}` : null,
    canFinishBout: !completed && pending !== null && !bout.timer.running,
    canDrawBout: canDrawBout(state),
    canStartDaihyosen: canStartDaihyosen(state),
    members: { red: members('red'), white: members('white') },
  };
}

function describeBout(result: BoutResult, row: BoutRowView): string {
  if (result.winner === null) return describeOutcome(result, null);
  const who = row[result.winner]?.name ?? sideName(result.winner);
  return describeOutcome(result, { name: who });
}

/** The first queued match, for "next match" on idle screens. */
export const nextQueued = (snapshot: CourtSnapshot): MatchSummary | null =>
  snapshot.queue[0] ?? null;
