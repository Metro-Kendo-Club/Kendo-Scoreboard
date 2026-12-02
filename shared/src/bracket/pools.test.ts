import { describe, expect, it } from 'vitest';
import { poolStandings, roundRobinPairs } from './pools.js';

describe('roundRobinPairs', () => {
  it.each([3, 4, 5, 6])('pairs every team once with every other for %i teams', (n) => {
    const pairs = roundRobinPairs(n);
    expect(pairs).toHaveLength((n * (n - 1)) / 2);
    const keys = new Set(pairs.map(([a, b]) => `${a}-${b}`));
    expect(keys.size).toBe(pairs.length);
    for (const [a, b] of pairs) expect(a).toBeLessThan(b);
  });

  it('never has a team fight twice in a row with 4 teams', () => {
    const pairs = roundRobinPairs(4);
    // Rounds of 2 matches: each round has 4 distinct teams.
    for (let r = 0; r < 3; r++) {
      const round = pairs.slice(r * 2, r * 2 + 2).flat();
      expect(new Set(round).size).toBe(4);
    }
  });
});

describe('poolStandings', () => {
  const team = (id: number) => ({
    entryId: id,
    playerId: null,
    teamId: id,
    name: `T${id}`,
    dojo: '',
  });
  const played = (
    red: number,
    white: number,
    winnerSide: 'red' | 'white' | null,
    r: [number, number],
    w: [number, number],
  ) => ({
    red: team(red),
    white: team(white),
    status: 'completed' as const,
    winnerSide,
    teamTally: { red: { wins: r[0], ippon: r[1] }, white: { wins: w[0], ippon: w[1] } },
  });
  const teams = [1, 2, 3].map((id) => ({ id, name: `T${id}` }));

  it('ranks by match points, then bout wins, then ippon, counting hikiwake as 1', () => {
    const rows = poolStandings(teams, [
      played(1, 2, null, [2, 4], [2, 4]), // hikiwake
      played(1, 3, 'red', [3, 5], [1, 2]),
      played(2, 3, 'red', [2, 3], [1, 3]),
      // Not played yet: ignored.
      { ...played(3, 1, 'white', [0, 0], [5, 9]), status: 'scheduled' as const },
    ]);
    expect(rows.map((r) => [r.name, r.points, r.boutWins, r.ippon, r.rank])).toEqual([
      // T1 and T2 both 3 points; T1 has more bout wins (5 vs 4).
      ['T1', 3, 5, 9, 1],
      ['T2', 3, 4, 7, 2],
      ['T3', 0, 2, 5, 3],
    ]);
    expect(rows[0]).toMatchObject({ played: 2, wins: 1, draws: 1, losses: 0, level: false });
  });

  it('flags teams level on everything so officials can decide', () => {
    const rows = poolStandings(teams, [
      played(1, 2, 'red', [3, 4], [2, 3]),
      played(2, 3, 'red', [3, 4], [2, 3]),
      played(3, 1, 'red', [3, 4], [2, 3]),
    ]);
    expect(rows.every((r) => r.level && r.rank === 1)).toBe(true);
  });
});
