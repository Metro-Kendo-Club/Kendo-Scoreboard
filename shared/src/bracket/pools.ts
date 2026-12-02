import type { AdminMatchDto } from '../api/admin.js';

/**
 * Every pairing of `n` teams (by index), ordered in rounds by the circle method so a
 * team fights at most once per round and gets a rest between its matches.
 */
export function roundRobinPairs(n: number): [number, number][] {
  const slots: (number | null)[] = Array.from({ length: n }, (_, i) => i);
  if (n % 2 === 1) slots.push(null); // a team sits out each round
  const m = slots.length;
  const pairs: [number, number][] = [];
  for (let round = 0; round < m - 1; round++) {
    for (let i = 0; i < m / 2; i++) {
      const a = slots[i] ?? null;
      const b = slots[m - 1 - i] ?? null;
      if (a !== null && b !== null) pairs.push(a < b ? [a, b] : [b, a]);
    }
    // Keep the first slot fixed and rotate the rest one step.
    slots.splice(1, 0, slots.pop() ?? null);
  }
  return pairs;
}

export interface PoolStanding {
  teamId: number;
  name: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  /** 2 for a win, 1 for a hikiwake. */
  points: number;
  boutWins: number;
  ippon: number;
  /** 1-based; teams level on points, bout wins and ippon share a rank. */
  rank: number;
  /** Level with another team: the officials decide by daihyosen or hantei. */
  level: boolean;
}

type PoolMatch = Pick<AdminMatchDto, 'red' | 'white' | 'status' | 'winnerSide' | 'teamTally'>;

/** Pool table: match points (win 2, hikiwake 1), then bout wins, then ippon. */
export function poolStandings(
  teams: { id: number; name: string }[],
  matches: PoolMatch[],
): PoolStanding[] {
  const rows = new Map<number, PoolStanding>(
    teams.map((t) => [
      t.id,
      {
        teamId: t.id,
        name: t.name,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        points: 0,
        boutWins: 0,
        ippon: 0,
        rank: 0,
        level: false,
      },
    ]),
  );
  for (const m of matches) {
    if (m.status !== 'completed') continue;
    for (const side of ['red', 'white'] as const) {
      const id = m[side]?.teamId;
      const row = id != null ? rows.get(id) : undefined;
      if (!row) continue;
      row.played++;
      if (m.winnerSide === null) {
        row.draws++;
        row.points += 1;
      } else if (m.winnerSide === side) {
        row.wins++;
        row.points += 2;
      } else {
        row.losses++;
      }
      row.boutWins += m.teamTally?.[side].wins ?? 0;
      row.ippon += m.teamTally?.[side].ippon ?? 0;
    }
  }
  const cmp = (a: PoolStanding, b: PoolStanding) =>
    b.points - a.points || b.boutWins - a.boutWins || b.ippon - a.ippon;
  const sorted = [...rows.values()].sort((a, b) => cmp(a, b) || a.name.localeCompare(b.name));
  for (const r of sorted) {
    r.rank = 1 + sorted.filter((o) => cmp(o, r) < 0).length;
    r.level = sorted.some((o) => o !== r && cmp(o, r) === 0);
  }
  return sorted;
}
