import { z } from 'zod';
import { shimpanIdsSchema } from '../domain/shimpan.js';
import { DECLARABLE_RESULT_TYPES, SIDES, TECHNIQUES } from '../domain/types.js';

/**
 * Operator commands sent over the socket. Every command carries a `clientCmdId`
 * (so a retry after reconnect is applied once) and the `matchId` the operator
 * believes is loaded (so a stale screen cannot score on the wrong match).
 */
const base = {
  clientCmdId: z.string().min(8).max(64),
  matchId: z.number().int().positive(),
};
const side = z.enum(SIDES);

export const MAX_TIME_MS = 60 * 60_000;

export const operatorCommandSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('score'), side, technique: z.enum(TECHNIQUES) }),
  z.object({ ...base, type: z.literal('hansoku'), side }),
  z.object({ ...base, type: z.literal('startTimer') }),
  z.object({ ...base, type: z.literal('stopTimer') }),
  z.object({
    ...base,
    type: z.literal('adjustTime'),
    deltaMs: z
      .number()
      .int()
      .min(-MAX_TIME_MS)
      .max(MAX_TIME_MS)
      .refine((v) => v !== 0, 'deltaMs must not be 0'),
  }),
  z.object({ ...base, type: z.literal('setTime'), ms: z.number().int().min(0).max(MAX_TIME_MS) }),
  z.object({ ...base, type: z.literal('undo') }),
  z.object({ ...base, type: z.literal('startEncho') }),
  z.object({
    ...base,
    type: z.literal('declareWinner'),
    side,
    resultType: z.enum(DECLARABLE_RESULT_TYPES),
    reason: z.string().trim().min(1).max(500),
  }),
  /** Team matches: finish the current bout; `draw` finishes a tie at time as hikiwake. */
  z.object({ ...base, type: z.literal('completeBout'), draw: z.boolean().default(false) }),
  z.object({
    ...base,
    type: z.literal('startDaihyosen'),
    /** Lineup positions of each team's representative. */
    red: z.number().int().min(0).max(9).nullable().default(null),
    white: z.number().int().min(0).max(9).nullable().default(null),
  }),
  z.object({ ...base, type: z.literal('completeMatch') }),
  /** Take the unfinished match off the court, back to the front of the queue; clears its scores. */
  z.object({
    ...base,
    type: z.literal('returnToQueue'),
    reason: z.string().trim().min(1).max(500),
  }),
  /** Note who the shimpan are; never needed to score. */
  z.object({ ...base, type: z.literal('setShimpan'), shimpan: shimpanIdsSchema }),
]);

export type OperatorCommand = z.infer<typeof operatorCommandSchema>;

/** An operator command before the connection adds its `clientCmdId` and `matchId`. */
export type OperatorCommandInput = OperatorCommand extends infer C
  ? C extends OperatorCommand
    ? Omit<C, 'clientCmdId' | 'matchId'>
    : never
  : never;

export const loadMatchCommandSchema = z.object({
  clientCmdId: base.clientCmdId,
  matchId: base.matchId,
});
export type LoadMatchCommand = z.infer<typeof loadMatchCommandSchema>;
