import { z } from 'zod';
import { rulesConfigSchema } from '../domain/rules.js';
import { shimpanIdsSchema } from '../domain/shimpan.js';
import {
  BOUT_ENDINGS,
  DECLARABLE_RESULT_TYPES,
  MATCH_FORMATS,
  RESULT_TYPES,
  SIDES,
  TECHNIQUES,
} from '../domain/types.js';

const side = z.enum(SIDES);

export const outcomeSchema = z.object({
  winner: side,
  resultType: z.enum(RESULT_TYPES),
  reason: z.string().max(500).nullable(),
});

const boutResultSchema = z.union([
  outcomeSchema,
  z.object({
    winner: z.null(),
    resultType: z.literal('hikiwake'),
    reason: z.string().max(500).nullable(),
  }),
]);

const lineupMember = z.object({
  playerId: z.number().int(),
  name: z.string(),
  rank: z.string().nullable(),
});
const lineupSide = z.array(lineupMember.nullable()).max(10);
const lineupSchema = z.object({ red: lineupSide, white: lineupSide });

const lineupIdsSide = z.array(z.number().int().nullable()).max(10);
const lineupIdsSchema = z.object({ red: lineupIdsSide, white: lineupIdsSide });

const entryPair = z.object({
  red: z.number().int().nullable(),
  white: z.number().int().nullable(),
});

/** Payload schema for every event type. Keys are the event `type`. */
export const eventPayloadSchemas = {
  match_loaded: z.object({
    rules: rulesConfigSchema,
    courtId: z.number().int().nullable(),
    format: z.enum(MATCH_FORMATS).default('individual'),
    /** One for an individual match; one per position for a team match. */
    boutCount: z.number().int().min(1).max(10).default(1),
    /** Team matches: who fights each position, snapshotted when the match is loaded. */
    lineup: lineupSchema.nullable().default(null),
  }),
  /** The match left the court unfinished and went back to the front of its queue; its scores are cleared. */
  match_unloaded: z.object({
    by: z.enum(['admin', 'operator']),
    note: z.string().trim().min(1).max(500),
  }),
  point_scored: z.object({ side, technique: z.enum(TECHNIQUES) }),
  hansoku_given: z.object({ side }),
  /** Derived: emitted with every Nth hansoku; `causedBySeq` points at that hansoku. */
  hansoku_point: z.object({ side }),
  timer_started: z.object({}),
  timer_stopped: z.object({}),
  timer_expired: z.object({}),
  time_adjusted: z.object({ deltaMs: z.number().int() }),
  time_set: z.object({ ms: z.number().int().min(0) }),
  encho_started: z.object({}),
  winner_declared: z.object({
    side,
    resultType: z.enum(DECLARABLE_RESULT_TYPES),
    reason: z.string().trim().min(1).max(500),
  }),
  /** Team matches: the current bout ended; play moves on to the next bout. */
  bout_completed: z.object({ result: boutResultSchema }),
  /** Team matches: both teams level on wins and ippon; one sudden-death bout follows. */
  daihyosen_started: z.object({
    /** Lineup positions of the two representatives, when chosen. */
    red: z.number().int().min(0).nullable().default(null),
    white: z.number().int().min(0).nullable().default(null),
  }),
  /** A team match in a pool may end in hikiwake, with no winner. */
  match_completed: z.object({ outcome: boutResultSchema }),
  event_undone: z.object({ targetSeq: z.number().int().positive() }),
  admin_edit: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('set_result'), outcome: outcomeSchema, note: z.string().max(500) }),
    z.object({
      kind: z.literal('players_changed'),
      before: entryPair,
      after: entryPair,
      note: z.string().max(500),
    }),
    /**
     * Team matches: player ids per position (null = empty), before and after the change.
     * `lineup` is set when an admin corrects who fought a match already on a court: it
     * replaces the names snapshotted at load, while points and results keep their position.
     */
    z.object({
      kind: z.literal('lineup_changed'),
      before: lineupIdsSchema,
      after: lineupIdsSchema,
      note: z.string().max(500),
      lineup: lineupSchema.optional(),
    }),
    /** The match's shushin and fukushin, noted or corrected at any time, even after it ended. */
    z.object({
      kind: z.literal('shimpan_changed'),
      before: shimpanIdsSchema,
      after: shimpanIdsSchema,
      by: z.enum(['admin', 'operator']),
      note: z.string().max(500),
    }),
    /** The match's stage label, e.g. "Semifinal A" (null = none), changed at any time. */
    z.object({
      kind: z.literal('label_changed'),
      before: z.string().nullable(),
      after: z.string().nullable(),
      note: z.string().max(500),
    }),
    /**
     * A finished match's score corrected in the bout `boutIndex`. The `removed` points and
     * hansoku stop counting but stay in the log; marks added follow as events caused by
     * this one. `result` and `outcome` are the bout's and match's results worked out from
     * the corrected score; null keeps them (e.g. a result an admin set by hand).
     */
    z.object({
      kind: z.literal('score_corrected'),
      removed: z.array(z.number().int().positive()),
      result: boutResultSchema.nullable(),
      outcome: boutResultSchema.nullable(),
      note: z.string().max(500),
      /** Seq of the point that counts as the bout's first (circled), when corrected. */
      first: z.number().int().positive().optional(),
      /** How the admin said the bout ended, when they corrected it. */
      ending: z.enum(BOUT_ENDINGS).optional(),
    }),
  ]),
} as const;

export type EventType = keyof typeof eventPayloadSchemas;
export const EVENT_TYPES = Object.keys(eventPayloadSchemas) as EventType[];

type PayloadOf<T extends EventType> = z.infer<(typeof eventPayloadSchemas)[T]>;

interface EventEnvelope {
  /** 1-based, unique and gapless per match. */
  seq: number;
  /** Server epoch ms. */
  at: number;
  /** Always 0 for individual matches; team matches will use one bout per position. */
  boutIndex: number;
  /** For derived events, the seq of the event that caused them. */
  causedBySeq: number | null;
}

export type MatchEvent = {
  [T in EventType]: EventEnvelope & { type: T; payload: PayloadOf<T> };
}[EventType];

export type MatchEventOf<T extends EventType> = Extract<MatchEvent, { type: T }>;

const envelopeSchema = z.object({
  seq: z.number().int().positive(),
  at: z.number().int().nonnegative(),
  boutIndex: z.number().int().min(0),
  causedBySeq: z.number().int().positive().nullable(),
});

export const matchEventSchema = z.discriminatedUnion(
  'type',
  EVENT_TYPES.map((type) =>
    envelopeSchema.extend({ type: z.literal(type), payload: eventPayloadSchemas[type] }),
  ) as unknown as [z.ZodObject, ...z.ZodObject[]],
);

/** Validate an event read from storage. Throws on malformed rows. */
export const parseMatchEvent = (raw: unknown): MatchEvent =>
  matchEventSchema.parse(raw) as unknown as MatchEvent;

/** Events the operator's "undo" can revert. Timer start/stop and lifecycle events are not undoable. */
export const UNDOABLE_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'point_scored',
  'hansoku_given',
  'time_adjusted',
  'time_set',
  'encho_started',
  'winner_declared',
  'bout_completed',
  'daihyosen_started',
]);
