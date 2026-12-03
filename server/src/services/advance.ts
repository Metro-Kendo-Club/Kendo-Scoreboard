import type { LineupIds } from '@kendo/shared';
import { eq } from 'drizzle-orm';
import type { Executor } from '../db/client.js';
import { matches } from '../db/schema.js';

type MatchRow = typeof matches.$inferSelect;

export function winnerEntryId(m: Pick<MatchRow, 'winnerSide' | 'redEntryId' | 'whiteEntryId'>) {
  if (m.winnerSide === 'red') return m.redEntryId;
  if (m.winnerSide === 'white') return m.whiteEntryId;
  return null;
}

/** The winning team of a completed team match. */
export function winnerTeamId(m: Pick<MatchRow, 'winnerSide' | 'redTeamId' | 'whiteTeamId'>) {
  if (m.winnerSide === 'red') return m.redTeamId;
  if (m.winnerSide === 'white') return m.whiteTeamId;
  return null;
}

/**
 * Put a completed match's winner into its next match. A team moves on with the lineup it
 * just fought with; the admin can change it before the next match starts. Idempotent; a
 * next match that has already been played is never changed (callers check that before
 * correcting a result). Returns the court of the next match, if any, so its screens can
 * refresh.
 */
export function advanceWinner(tx: Executor, matchId: number): number | null {
  const m = tx.select().from(matches).where(eq(matches.id, matchId)).get();
  if (!m || m.status !== 'completed' || m.nextMatchId === null || m.nextSide === null) return null;
  const next = tx.select().from(matches).where(eq(matches.id, m.nextMatchId)).get();
  if (!next || hasStarted(next)) return null;
  const side = m.nextSide;

  if (m.format === 'team') {
    const winner = winnerTeamId(m);
    if (winner === null || m.winnerSide === null) return null;
    if ((side === 'red' ? next.redTeamId : next.whiteTeamId) === winner) return next.courtId;
    const lineup = next.lineupJson
      ? (JSON.parse(next.lineupJson) as LineupIds)
      : { red: [], white: [] };
    const fought = m.lineupJson ? (JSON.parse(m.lineupJson) as LineupIds)[m.winnerSide] : null;
    if (fought) lineup[side] = fought;
    tx.update(matches)
      .set({
        ...(side === 'red' ? { redTeamId: winner } : { whiteTeamId: winner }),
        lineupJson: JSON.stringify(lineup),
      })
      .where(eq(matches.id, next.id))
      .run();
    return next.courtId;
  }

  const winner = winnerEntryId(m);
  if (winner === null) return null;
  if ((side === 'red' ? next.redEntryId : next.whiteEntryId) === winner) return next.courtId;
  tx.update(matches)
    .set(side === 'red' ? { redEntryId: winner } : { whiteEntryId: winner })
    .where(eq(matches.id, next.id))
    .run();
  return next.courtId;
}

/** Played or being played. Admin edits add events too, so this is not `lastSeq > 0`. */
export const hasStarted = (m: Pick<MatchRow, 'status'>) =>
  m.status === 'in_progress' || m.status === 'completed';
