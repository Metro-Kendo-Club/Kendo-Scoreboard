import { z } from 'zod';

const MINUTE = 60_000;

/** Per-division rules. Every field has the default from the tournament brief. */
export const rulesConfigSchema = z.object({
  matchTimeMs: z
    .number()
    .int()
    .min(10_000)
    .max(60 * MINUTE)
    .default(5 * MINUTE),
  pointsToWin: z.number().int().min(1).max(5).default(2),
  /** Every Nth hansoku gives the opponent one point. */
  hansokuPerPoint: z.number().int().min(1).max(10).default(2),
  enchoEnabled: z.boolean().default(true),
  /** null = sudden death with no time limit (timer counts up). */
  enchoTimeMs: z
    .number()
    .int()
    .min(10_000)
    .max(60 * MINUTE)
    .nullable()
    .default(null),
  /**
   * Team matches level on wins and ippon may end in hikiwake instead of a daihyosen.
   * Set for pool (round-robin) matches, never stored on a division.
   */
  teamDrawAllowed: z.boolean().default(false),
});

export type RulesConfig = z.infer<typeof rulesConfigSchema>;

export const DEFAULT_RULES: RulesConfig = rulesConfigSchema.parse({});
