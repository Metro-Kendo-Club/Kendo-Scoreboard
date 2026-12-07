export const SIDES = ['red', 'white'] as const;
/** Red is aka, white is shiro. */
export type Side = (typeof SIDES)[number];

export const opponentOf = (side: Side): Side => (side === 'red' ? 'white' : 'red');

/** Courts are numbered 1, 2, 3… and shown as letters A, B, C…, e.g. "Court A". */
export const courtLetter = (n: number): string => String.fromCharCode(64 + n);

export const TECHNIQUES = ['men', 'kote', 'do', 'tsuki'] as const;
export type Technique = (typeof TECHNIQUES)[number];

/** A point is either a scoring technique or awarded because the opponent reached a hansoku threshold. */
export type PointKind = Technique | 'hansoku';

/**
 * How a match was won.
 * - points:   a side reached `pointsToWin`
 * - time:     a side led when regulation (or limited encho) time expired
 * - encho:    first point in encho
 * - decision: operator declared a winner (hantei) with a reason
 * - forfeit:  withdrawal, injury, no-show (kiken / fusenshou)
 * - bye:      bracket bye, no match played
 * - admin:    result set or corrected by an admin edit
 * - team:     team match decided by bout wins, then ippon, then daihyosen
 * - hikiwake: a draw with no winner (team bouts, and team matches in a pool)
 */
export const RESULT_TYPES = [
  'points',
  'time',
  'encho',
  'decision',
  'forfeit',
  'bye',
  'admin',
  'team',
  'hikiwake',
] as const;
export type ResultType = (typeof RESULT_TYPES)[number];

export const DECLARABLE_RESULT_TYPES = ['decision', 'forfeit'] as const;
export type DeclarableResultType = (typeof DECLARABLE_RESULT_TYPES)[number];

/**
 * How an admin can say a finished bout ended when correcting it: `score` works it out
 * from the score (points, lead at time, or encho when the bout went to encho), `encho`
 * gives it to the side ahead, `decision` is a hantei, `hikiwake` a level team bout.
 */
export const BOUT_ENDINGS = ['score', 'encho', 'decision', 'hikiwake'] as const;
export type BoutEnding = (typeof BOUT_ENDINGS)[number];

/** A division and its matches are either individual (player vs player) or team (team vs team). */
export const MATCH_FORMATS = ['individual', 'team'] as const;
export type MatchFormat = (typeof MATCH_FORMATS)[number];

/** Team positions in fighting order, for a 5-person team. */
export const TEAM_POSITIONS = ['senpo', 'jiho', 'chuken', 'fukusho', 'taisho'] as const;
export type TeamPosition = (typeof TEAM_POSITIONS)[number];

export const TEAM_SIZES = [3, 5] as const;
export type TeamSize = (typeof TEAM_SIZES)[number];

/** Positions in fighting order: a 3-person team has senpo, chuken and taisho. */
export const teamPositions = (size: TeamSize): readonly TeamPosition[] =>
  size === 3 ? ['senpo', 'chuken', 'taisho'] : TEAM_POSITIONS;

export const positionLabel = (p: TeamPosition) => p.charAt(0).toUpperCase() + p.slice(1);

export const MATCH_STATUSES = ['scheduled', 'on_deck', 'in_progress', 'completed'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export type Phase = 'regulation' | 'encho';

export interface Outcome {
  winner: Side;
  resultType: ResultType;
  reason: string | null;
}

/** A team member as fielded in one match. */
export interface LineupMember {
  playerId: number;
  name: string;
  rank: string | null;
}

/** Who fights each position in a team match; null is an empty position (fusensho). */
export type Lineup = Record<Side, (LineupMember | null)[]>;

/**
 * How one bout of a team match ended: a win, or hikiwake (a draw, no winner). Also how a
 * whole match ended: a team match in a pool may be drawn.
 */
export type BoutResult = Outcome | { winner: null; resultType: 'hikiwake'; reason: string | null };
