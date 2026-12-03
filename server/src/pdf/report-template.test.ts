import { DEFAULT_RULES, type BracketDto, type MatchHistoryDto } from '@kendo/shared';
import { describe, expect, it } from 'vitest';
import { bracketStandings, pageSize, renderDivisionReport } from './report-template.js';

const person = (id: number, name: string) => ({
  entryId: id,
  playerId: id,
  teamId: null,
  name,
  dojo: 'Metro Ken',
});

function match(
  id: number,
  round: number,
  slot: number,
  red: string | null,
  white: string | null,
  winnerSide: 'red' | 'white' | null = null,
): MatchHistoryDto {
  return {
    id,
    matchNumber: id,
    divisionId: 1,
    divisionName: 'Open',
    bracketId: 1,
    round,
    roundLabel: round === 2 ? 'Final' : 'Semi-final',
    format: 'individual',
    lineup: null,
    encho: null,
    slot,
    started: winnerSide !== null,
    status: winnerSide ? 'completed' : 'scheduled',
    red: red ? person(id * 10, red) : null,
    white: white ? person(id * 10 + 1, white) : null,
    courtId: null,
    courtNumber: null,
    queuePosition: null,
    winnerSide,
    resultType: winnerSide ? 'points' : null,
    completedAt: winnerSide ? 1 : null,
    pool: null,
    teamTally: null,
    nextMatchId: null,
    loserNextMatchId: null,
    from: { red: null, white: null },
    score: winnerSide
      ? { red: ['M', 'M'], white: [], hansoku: { red: 0, white: 0 }, encho: false }
      : null,
  };
}

function bracketOf(matches: MatchHistoryDto[]): BracketDto {
  return {
    size: 4,
    seedingMode: 'manual',
    generatedAt: 0,
    entriesChanged: false,
    started: true,
    rounds: [
      { round: 1, label: 'Semi-final', matches: matches.filter((m) => m.round === 1) },
      { round: 2, label: 'Final', matches: matches.filter((m) => m.round === 2) },
    ],
  };
}

describe('bracketStandings', () => {
  it('gives gold, silver and two bronzes once the final is done', () => {
    const ms = [
      match(1, 1, 0, 'Ana', 'Ben', 'red'),
      match(2, 1, 1, 'Carl', 'Dina', 'white'),
      match(3, 2, 0, 'Ana', 'Dina', 'white'),
    ];
    const s = bracketStandings(bracketOf(ms), ms);
    expect(s?.first?.name).toBe('Dina');
    expect(s?.second?.name).toBe('Ana');
    expect(s?.third.map((c) => c.name)).toEqual(['Ben', 'Carl']);
  });

  it('is empty until the final is finished', () => {
    const ms = [
      match(1, 1, 0, 'Ana', 'Ben', 'red'),
      match(2, 1, 1, 'Carl', 'Dina'),
      match(3, 2, 0, 'Ana', null),
    ];
    expect(bracketStandings(bracketOf(ms), ms)).toBeNull();
  });
});

describe('pageSize', () => {
  const sized = (firstRound: number) =>
    pageSize({
      size: firstRound * 2,
      seedingMode: 'manual',
      generatedAt: 0,
      entriesChanged: false,
      started: false,
      rounds: [
        {
          round: 1,
          label: '',
          matches: Array.from({ length: firstRound }, (_, i) => match(i + 1, 1, i, 'a', 'b')),
        },
      ],
    });

  it('grows from A4 landscape to A3 and taller pages for big draws', () => {
    expect(pageSize(null)).toEqual({ width: 297, height: 210 });
    expect(sized(8)).toEqual({ width: 297, height: 210 }); // 16 players
    expect(sized(16)).toEqual({ width: 420, height: 297 }); // 32 players
    expect(sized(32).height).toBeGreaterThan(420); // 64 players
  });
});

describe('renderDivisionReport', () => {
  const ms = [
    match(1, 1, 0, 'Ana <b>', 'Ben', 'red'),
    match(2, 1, 1, 'Carl', 'Dina', 'white'),
    match(3, 2, 0, 'Ana <b>', 'Dina', null),
  ];
  const html = renderDivisionReport({
    tournamentName: 'Metro Ken Cup',
    divisionName: "Men's Open",
    rules: DEFAULT_RULES,
    bracket: bracketOf(ms),
    matches: ms,
    generatedAt: new Date('2026-10-19T09:00:00'),
  });

  it('is a self-contained page with the tournament, division and rules', () => {
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('Metro Ken Cup');
    expect(html).toContain('Men&#39;s Open');
    expect(html).toContain('5:00 · first to 2 · encho: sudden death');
    expect(html).not.toMatch(/<link|<script|src="http/); // nothing to fetch: works offline
  });

  it('escapes names', () => {
    expect(html).toContain('Ana &lt;b&gt;');
    expect(html).not.toContain('Ana <b>');
  });

  it('includes bracket rounds and a results table with scores', () => {
    expect(html).toContain('class="bracket"');
    expect(html).toContain('>Semi-final<');
    expect(html).toContain('>Final<');
    expect(html).toContain('M M – ·');
    expect(html).toContain('Not played');
  });
});
