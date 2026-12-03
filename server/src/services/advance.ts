import { opponentOf, type LineupIds, type Side } from '@kendo/shared';
import { eq } from 'drizzle-orm';
import type { Executor } from '../db/client.js';
import { matches } from '../db/schema.js';

type MatchRow = typeof matches.$inferSelect;

export function winnerEntryId(m: Pick<MatchRow, 'winnerSide' | 'redEntryId' | 'whiteEntryId'>) {
  if (m.winnerSide === 'red') return m.redEntryId;
  if (m.winnerSide === 'white') return m.whiteEntryId;
  return null;
}

/** The competitor (team id for team matches, else entry id) on one side of a match. */
export const sideOf = (m: MatchRow, side: Side) =>
  m.format === 'team'
    ? side === 'red'
      ? m.redTeamId
      : m.whiteTeamId
    : side === 'red'
      ? m.redEntryId
      : m.whiteEntryId;

/**
 * Put a completed match's winner into its next match, and its loser into the match it
 * goes to (e.g. a fight for 3rd place). A team moves on with the lineup it just fought
 * with; the admin can change it before the next match starts. Idempotent; a next match
 * that has already been played is never changed (callers check that before correcting a
 * result). Returns the courts of the matches changed, so their screens can refresh.
 */
export function advanceWinner(tx: Executor, matchId: number): number[] {
  const m = tx.select().from(matches).where(eq(matches.id, matchId)).get();
  if (!m || m.status !== 'completed' || m.winnerSide === null) return [];
  const courts: number[] = [];
  const moves = [
    { from: m.winnerSide, to: m.nextMatchId, side: m.nextSide },
    { from: opponentOf(m.winnerSide), to: m.loserNextMatchId, side: m.loserNextSide },
  ];
  for (const { from, to, side } of moves) {
    if (to === null || side === null) continue;
    const next = tx.select().from(matches).where(eq(matches.id, to)).get();
    if (!next || hasStarted(next)) continue;
    const who = sideOf(m, from);
    if (who === null) continue;
    if (sideOf(next, side) !== who) {
      if (m.format === 'team') {
        const lineup = next.lineupJson
          ? (JSON.parse(next.lineupJson) as LineupIds)
          : { red: [], white: [] };
        const fought = m.lineupJson ? (JSON.parse(m.lineupJson) as LineupIds)[from] : null;
        if (fought) lineup[side] = fought;
        tx.update(matches)
          .set({
            ...(side === 'red' ? { redTeamId: who } : { whiteTeamId: who }),
            lineupJson: JSON.stringify(lineup),
          })
          .where(eq(matches.id, next.id))
          .run();
      } else {
        tx.update(matches)
          .set(side === 'red' ? { redEntryId: who } : { whiteEntryId: who })
          .where(eq(matches.id, next.id))
          .run();
      }
    }
    if (next.courtId !== null) courts.push(next.courtId);
  }
  return courts;
}

/** Played or being played. Admin edits add events too, so this is not `lastSeq > 0`. */
export const hasStarted = (m: Pick<MatchRow, 'status'>) =>
  m.status === 'in_progress' || m.status === 'completed';
