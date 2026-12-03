import type { Side } from '../domain/types.js';
import { roundLabel } from './bracket.js';

/** The parts of a match the layout reads; AdminMatchDto fits. */
export interface KnockoutMatch {
  id: number;
  matchNumber: number | null;
  status: string;
  winnerSide: Side | null;
  red: { entryId: number } | null;
  white: { entryId: number } | null;
  /** For each side, the earlier match whose winner (or loser) fills it, set when it was created. */
  from?: Record<Side, { id: number; loser?: boolean } | null>;
}

/** A place in the drawn bracket: a match, or one not created yet whose feeders are known. */
export interface KnockoutCell<M> {
  slot: number;
  match: M | null;
  /** For a place with no match yet: the matches whose winners meet there (red, white). */
  feeders: [M | null, M | null];
}

export interface KnockoutLayout<M> {
  rounds: { round: number; label: string; cells: KnockoutCell<M>[] }[];
  /** Matches for losers, such as a fight for 3rd place, drawn apart from the bracket. */
  losers: M[];
}

const winnerOf = (m: KnockoutMatch) =>
  m.status === 'completed' && m.winnerSide ? (m[m.winnerSide]?.entryId ?? null) : null;

/**
 * Lay out matches made by hand as a single-elimination bracket. A side made "winner of
 * match #N" is fed by that match; otherwise the feeder is worked out from the results:
 * a match feeds the next match its winner fights in. A match with a "loser of match #N"
 * side, such as a fight for 3rd place, is kept apart in `losers`. Places
 * the next round needs but nobody has created yet are filled in, so the admin can see who
 * meets there. Returns null when the matches are not a knockout, such as a round robin
 * where someone fights again after losing or a draw.
 */
export function layoutKnockout<M extends KnockoutMatch>(input: M[]): KnockoutLayout<M> | null {
  const losers = input.filter((m) => m.from?.red?.loser || m.from?.white?.loser);
  const knockout = input.filter((m) => !losers.includes(m));
  if (knockout.length === 0) return null;
  const ms = [...knockout].sort((a, b) => (a.matchNumber ?? a.id) - (b.matchNumber ?? b.id));

  // Who fed each match, by side, and each match's round.
  const feeders = new Map<number, M[]>();
  const round = new Map<number, number>();
  const fedInto = new Set<number>();
  const lastMatch = new Map<number, M>();
  const byId = new Map(ms.map((m) => [m.id, m]));
  for (const m of ms) {
    const from: M[] = [];
    for (const side of ['red', 'white'] as const) {
      const c = m[side];
      const link = m.from?.[side];
      const linked = link ? byId.get(link.id) : undefined;
      if (linked) {
        from.push(linked);
        fedInto.add(linked.id);
        if (c) lastMatch.set(c.entryId, m);
        continue;
      }
      if (!c) continue;
      const prev = lastMatch.get(c.entryId);
      if (prev) {
        if (winnerOf(prev) !== c.entryId) return null;
        from.push(prev);
        fedInto.add(prev.id);
      }
      lastMatch.set(c.entryId, m);
    }
    feeders.set(m.id, from);
    round.set(m.id, 1 + Math.max(0, ...from.map((f) => round.get(f.id) ?? 1)));
  }

  // Order the first round so the matches that feed the same match sit together.
  const firstRound: M[] = [];
  const visit = (m: M) => {
    const from = feeders.get(m.id) ?? [];
    if (from.length === 0) firstRound.push(m);
    from.forEach(visit);
  };
  ms.filter((m) => !fedInto.has(m.id))
    .sort((a, b) => (round.get(b.id) ?? 1) - (round.get(a.id) ?? 1))
    .forEach(visit);

  const maxRound = Math.max(...round.values());
  const totalRounds = Math.max(maxRound, Math.ceil(Math.log2(Math.max(firstRound.length, 1))) + 1);
  const capacity = (r: number) => 2 ** (totalRounds - r);

  const slots = new Map<number, number>();
  const cells: Map<number, KnockoutCell<M>>[] = Array.from(
    { length: totalRounds + 1 },
    () => new Map(),
  );
  const place = (r: number, m: M, preferred: number) => {
    let s = preferred;
    while (cells[r]?.has(s)) s++;
    if (s >= capacity(r)) return false;
    slots.set(m.id, s);
    cells[r]?.set(s, { slot: s, match: m, feeders: [null, null] });
    return true;
  };
  for (const [i, m] of firstRound.entries()) if (!place(1, m, i)) return null;
  for (let r = 2; r <= maxRound; r++) {
    for (const m of ms.filter((x) => round.get(x.id) === r)) {
      const from = (feeders.get(m.id) ?? []).map((f) => slots.get(f.id) ?? 0);
      if (!place(r, m, Math.floor(Math.min(...from) / 2))) return null;
    }
  }

  // Places in later rounds that earlier matches lead to but nobody has created yet.
  for (let r = 2; r <= totalRounds; r++) {
    for (let s = 0; s < capacity(r); s++) {
      if (cells[r]?.has(s)) continue;
      const a = cells[r - 1]?.get(2 * s);
      const b = cells[r - 1]?.get(2 * s + 1);
      if (!a && !b) continue;
      cells[r]?.set(s, { slot: s, match: null, feeders: [a?.match ?? null, b?.match ?? null] });
    }
  }

  return {
    rounds: Array.from({ length: totalRounds }, (_, i) => ({
      round: i + 1,
      label: roundLabel(i + 1, totalRounds),
      cells: [...(cells[i + 1]?.values() ?? [])].sort((a, b) => a.slot - b.slot),
    })),
    losers,
  };
}
