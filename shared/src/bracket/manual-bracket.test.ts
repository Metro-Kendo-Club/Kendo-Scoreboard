import { describe, expect, it } from 'vitest';
import { layoutKnockout, type KnockoutMatch } from './manual-bracket.js';

const match = (
  n: number,
  red: number,
  white: number,
  winner: 'red' | 'white' | null = null,
): KnockoutMatch => ({
  id: 100 + n,
  matchNumber: n,
  status: winner ? 'completed' : 'scheduled',
  winnerSide: winner,
  red: { entryId: red },
  white: { entryId: white },
});

/** Each round as "slot:#match" or "slot:(#a,#b)" for a place not created yet. */
const shape = (ms: KnockoutMatch[]) =>
  layoutKnockout(ms)?.rounds.map((r) => ({
    label: r.label,
    cells: r.cells.map((c) =>
      c.match
        ? `${c.slot}:#${c.match.matchNumber}`
        : `${c.slot}:(${c.feeders.map((f) => (f ? `#${f.matchNumber}` : '-')).join(',')})`,
    ),
  }));

// Seeds 1v8, 4v5, 2v7, 3v6, as created for an 8-team elimination; the top seed wins.
const eliminations = [
  match(1, 1, 8, 'red'),
  match(2, 4, 5, 'red'),
  match(3, 2, 7, 'red'),
  match(4, 3, 6, 'red'),
];

describe('layoutKnockout', () => {
  it('shows where the winners meet before the semi-finals and final are created', () => {
    expect(shape(eliminations)).toEqual([
      { label: 'Quarter-final', cells: ['0:#1', '1:#2', '2:#3', '3:#4'] },
      { label: 'Semi-final', cells: ['0:(#1,#2)', '1:(#3,#4)'] },
      { label: 'Final', cells: ['0:(-,-)'] },
    ]);
  });

  it('places each later match beside the matches whose winners it holds', () => {
    // Semi-final A is the winners of #1 and #4, so #4 moves up beside #1.
    const ms = [...eliminations, match(5, 1, 3, 'white'), match(6, 4, 2, 'red'), match(7, 3, 4)];
    expect(shape(ms)).toEqual([
      { label: 'Quarter-final', cells: ['0:#1', '1:#4', '2:#2', '3:#3'] },
      { label: 'Semi-final', cells: ['0:#5', '1:#6'] },
      { label: 'Final', cells: ['0:#7'] },
    ]);
  });

  it('follows "winner of match #N" links before anyone is known', () => {
    // The whole bracket set up before play: Semifinal A takes the winners of #1 and #2,
    // Semifinal B of #3 and #4, and the Final the two semi-final winners.
    const tbd = (n: number, red: number, white: number): KnockoutMatch => ({
      id: 100 + n,
      matchNumber: n,
      status: 'scheduled',
      winnerSide: null,
      red: null,
      white: null,
      from: { red: { id: 100 + red }, white: { id: 100 + white } },
    });
    const ms = [
      ...eliminations.map((m) => ({ ...m, status: 'scheduled', winnerSide: null })),
      tbd(5, 3, 4),
      tbd(6, 1, 2),
      tbd(7, 6, 5),
    ];
    expect(shape(ms)).toEqual([
      { label: 'Quarter-final', cells: ['0:#1', '1:#2', '2:#3', '3:#4'] },
      { label: 'Semi-final', cells: ['0:#6', '1:#5'] },
      { label: 'Final', cells: ['0:#7'] },
    ]);
  });

  it('keeps a fight for 3rd place, fed by the semi-final losers, beside the bracket', () => {
    // Semis 5 (1 beats 4) and 6 (3 beats 2), then 3rd place #7 and the final #8.
    const linked = (
      m: KnockoutMatch,
      red: number,
      white: number,
      loser = false,
    ): KnockoutMatch => ({
      ...m,
      from: { red: { id: 100 + red, loser }, white: { id: 100 + white, loser } },
    });
    const ms = [
      ...eliminations,
      linked(match(5, 1, 4, 'red'), 1, 2),
      linked(match(6, 2, 3, 'white'), 3, 4),
      linked(match(7, 4, 2), 5, 6, true),
      linked(match(8, 1, 3), 5, 6),
    ];
    expect(shape(ms)).toEqual([
      { label: 'Quarter-final', cells: ['0:#1', '1:#2', '2:#3', '3:#4'] },
      { label: 'Semi-final', cells: ['0:#5', '1:#6'] },
      { label: 'Final', cells: ['0:#8'] },
    ]);
    expect(layoutKnockout(ms)?.losers.map((m) => m.matchNumber)).toEqual([7]);
  });

  it('is not a knockout when someone fights again after losing', () => {
    // A three-player round robin: 2 lost the first match and fights again.
    expect(layoutKnockout([match(1, 1, 2, 'red'), match(2, 1, 3), match(3, 2, 3)])).toBeNull();
  });

  it('is not a knockout when someone fights again before their match is decided', () => {
    expect(layoutKnockout([match(1, 1, 2), match(2, 1, 3)])).toBeNull();
    const draw = { ...match(1, 1, 2), status: 'completed' };
    expect(layoutKnockout([draw, match(2, 1, 3)])).toBeNull();
  });
});
