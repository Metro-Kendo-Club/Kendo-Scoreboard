import { DEFAULT_RULES, type RulesConfig } from '../domain/rules.js';
import type {
  BoutResult,
  Lineup,
  LineupMember,
  MatchFormat,
  Outcome,
  Phase,
  PointKind,
  Side,
} from '../domain/types.js';
import { countdownTimer, type TimerState } from '../timer/timer.js';

export interface ScoredPoint {
  seq: number;
  side: Side;
  kind: PointKind;
  phase: Phase;
  at: number;
}

/** One bout between two competitors. An individual match has exactly one bout. */
export interface BoutState {
  phase: Phase;
  timer: TimerState;
  /** The countdown for the current phase reached zero. */
  timeExpired: boolean;
  /** Whether the timer has ever been started in this bout. */
  started: boolean;
  /** Chronological. */
  points: ScoredPoint[];
  hansoku: Record<Side, number>;
  declared: Outcome | null;
  /** Team matches: set by `bout_completed`; absent in states cached before team matches. */
  result?: BoutResult | null;
  /** Seq of the `bout_completed` event, so undo can tell it apart. */
  resultSeq?: number | null;
  /** The extra sudden-death bout that settles a level team match. */
  daihyosen?: boolean;
  /** A point an admin corrected to be the bout's first; kept at the head of `points`. */
  firstSeq?: number | null;
  /** Daihyosen only: the member each team sent out. */
  representatives?: Record<Side, LineupMember | null>;
}

export interface MatchState {
  loaded: boolean;
  format: MatchFormat;
  /** Team matches: who fights each position. */
  lineup?: Lineup | null;
  rules: RulesConfig;
  bouts: BoutState[];
  activeBout: number;
  completed: boolean;
  /** Outcome confirmed by `match_completed`. */
  finalOutcome: BoutResult | null;
  /** Outcome set by an admin edit; takes precedence over everything else. */
  override: Outcome | null;
  /** Highest seq in the log, including undone events and undo markers. */
  lastSeq: number;
  /** Seqs of applied (not undone) undoable events, oldest first. */
  undoStack: number[];
}

export const newBout = (rules: RulesConfig): BoutState => ({
  phase: 'regulation',
  timer: countdownTimer(rules.matchTimeMs),
  timeExpired: false,
  started: false,
  points: [],
  hansoku: { red: 0, white: 0 },
  declared: null,
  result: null,
  resultSeq: null,
});

export const initialMatchState = (): MatchState => ({
  loaded: false,
  format: 'individual',
  rules: DEFAULT_RULES,
  bouts: [],
  activeBout: 0,
  completed: false,
  finalOutcome: null,
  override: null,
  lastSeq: 0,
  undoStack: [],
});
