import { z } from 'zod';
import type { LoadMatchCommand, OperatorCommand } from '../commands/commands.js';
import type { Shimpan } from '../domain/shimpan.js';
import type { Lineup, MatchFormat, MatchStatus } from '../domain/types.js';
import type { DecideErrorCode } from '../reducer/decide.js';
import type { MatchState } from '../reducer/state.js';

export const CLIENT_ROLES = ['operator', 'display', 'admin'] as const;
export type ClientRole = (typeof CLIENT_ROLES)[number];

export const joinCourtSchema = z.object({
  courtNumber: z.number().int().min(1).max(99),
  role: z.enum(['operator', 'display']),
});
export type JoinCourt = z.infer<typeof joinCourtSchema>;

export interface CompetitorInfo {
  /** The division entry, or for a team match the team. */
  entryId: number;
  /** Null for a team. */
  playerId: number | null;
  /** Null for a player. */
  teamId: number | null;
  name: string;
  dojo: string;
}

/** What screens need to label a match. Scoring state travels separately as MatchState. */
export interface MatchSummary {
  id: number;
  matchNumber: number | null;
  divisionName: string | null;
  round: number | null;
  /** "Final", "Semi-final"... for bracket matches, or the label given to a one-off match. */
  roundLabel: string | null;
  format: MatchFormat;
  status: MatchStatus;
  red: CompetitorInfo | null;
  white: CompetitorInfo | null;
  /** Team matches: who fights each position, senpo first. */
  lineup?: Lineup | null;
  /** The match's shushin and fukushin, if anyone has noted them. */
  shimpan?: Shimpan | null;
}

export interface CourtInfo {
  id: number;
  number: number;
  name: string | null;
}

/** Full state of one court. Sent on join, on reconnect, and after every change. */
export interface CourtSnapshot {
  court: CourtInfo;
  /** The loaded match; stays set after completion until the next match is loaded. */
  current: { match: MatchSummary; state: MatchState } | null;
  /** Matches waiting on this court, in order. */
  queue: MatchSummary[];
  /** Server epoch ms when the snapshot was built. */
  serverNow: number;
}

export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_JOINED'
  | 'FORBIDDEN'
  | 'COURT_NOT_FOUND'
  | 'MATCH_NOT_FOUND'
  | 'WRONG_MATCH'
  | 'COURT_BUSY'
  | 'BAD_PIN'
  | 'MATCH_NOT_READY'
  | 'INTERNAL'
  | DecideErrorCode;

export interface ErrorInfo {
  code: ErrorCode;
  message: string;
}

export type Ack<T = undefined> = { ok: true; data: T } | { ok: false; error: ErrorInfo };

/** Socket.IO event maps, shared so both ends are type-checked. */
export interface ServerToClientEvents {
  'court:state': (snapshot: CourtSnapshot) => void;
  /** Lightweight nudge to admin screens: something changed, refetch. */
  'admin:changed': () => void;
  /** The tournament or its courts changed; court screens should join again. */
  'court:rejoin': () => void;
}

export interface ClientToServerEvents {
  'admin:join': (req: { pin: string | null }, ack: (res: Ack) => void) => void;
  'court:join': (req: JoinCourt, ack: (res: Ack<CourtSnapshot>) => void) => void;
  'time:ping': (clientSendMs: number, ack: (serverNowMs: number) => void) => void;
  'match:load': (cmd: LoadMatchCommand, ack: (res: Ack) => void) => void;
  'match:command': (cmd: OperatorCommand, ack: (res: Ack) => void) => void;
  /** Take a waiting match off this court's queue; it goes back to the unassigned list. */
  'match:dequeue': (cmd: LoadMatchCommand, ack: (res: Ack) => void) => void;
}
