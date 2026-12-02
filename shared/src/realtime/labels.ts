import type { PointKind, ResultType } from '../domain/types.js';

export const POINT_SYMBOLS: Record<PointKind, string> = {
  men: 'M',
  kote: 'K',
  do: 'D',
  tsuki: 'T',
  hansoku: 'H',
};

export const RESULT_LABELS: Record<ResultType, string> = {
  points: 'Points',
  time: 'Lead at time',
  encho: 'Encho',
  decision: 'Decision',
  forfeit: 'Forfeit',
  bye: 'Bye',
  admin: 'Admin',
  team: 'Team result',
  hikiwake: 'Hikiwake',
};

/**
 * m:ss. Countdowns round up so 0:00 appears only when time is truly up;
 * count-up (encho) rounds down like a stopwatch.
 */
export function formatClock(ms: number, mode: 'down' | 'up' = 'down'): string {
  const seconds = Math.max(0, ms) / 1000;
  const total = mode === 'down' ? Math.ceil(seconds) : Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
