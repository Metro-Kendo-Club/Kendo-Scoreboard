import { describe, expect, it } from 'vitest';
import { parseCsv } from '../import/csv.js';
import { csvCell, historyCsv } from './csv-export.js';
import type { MatchHistoryDto } from './history.js';

const base: MatchHistoryDto = {
  id: 1,
  matchNumber: 7,
  divisionId: 1,
  divisionName: "Men's Open",
  bracketId: 1,
  round: 2,
  roundLabel: 'Semi-final',
  format: 'individual',
  lineup: null,
  shimpan: null,
  label: null,
  recordedBy: null,
  encho: null,
  slot: 0,
  started: true,
  status: 'completed',
  red: { entryId: 1, playerId: 1, teamId: null, name: 'Tanaka, Kenji', dojo: 'Metro Ken' },
  white: { entryId: 2, playerId: 2, teamId: null, name: 'José "Pepe" Cruz', dojo: '剣道会' },
  courtId: 1,
  courtNumber: 2,
  queuePosition: null,
  winnerSide: 'red',
  resultType: 'encho',
  completedAt: new Date(2026, 9, 19, 14, 5, 9).getTime(),
  pool: null,
  teamTally: null,
  nextMatchId: null,
  loserNextMatchId: null,
  from: { red: null, white: null },
  score: {
    red: ['M', 'K'],
    white: ['D'],
    hansoku: { red: 0, white: 2 },
    encho: true,
    firstSide: 'red',
  },
};

describe('csvCell', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(3)).toBe('3');
  });

  it('stops names from running as spreadsheet formulas', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell(-1)).toBe('-1'); // real numbers are left alone
  });
});

describe('historyCsv', () => {
  it('writes one row per match that reads back exactly', () => {
    const sensei = (playerId: number, name: string) => ({ playerId, name, dojo: '', rank: null });
    const csv = historyCsv([
      {
        ...base,
        shimpan: { shushin: sensei(10, 'Ono'), fukushin: [null, sensei(11, 'Reyes')] },
      },
      {
        ...base,
        id: 2,
        matchNumber: 8,
        status: 'scheduled',
        winnerSide: null,
        resultType: null,
        completedAt: null,
        score: null,
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('\r\n');
    const [header, row, waiting] = parseCsv(csv).filter((r) => r.length > 1);
    expect(header?.slice(0, 5)).toEqual(['Match', 'Division', 'Round', 'Court', 'Red']);
    expect(row).toEqual([
      '7',
      "Men's Open",
      'Semi-final',
      'B',
      'Tanaka, Kenji',
      'Metro Ken',
      'José "Pepe" Cruz',
      '剣道会',
      'Finished',
      'Tanaka, Kenji',
      'Encho',
      'Ⓜ K', // the match's first point is circled
      'D',
      '0',
      '2',
      'Yes',
      '2026-10-19 14:05:09',
      'Ono',
      '', // a fukushin nobody noted stays blank, and the next one keeps its column
      'Reyes',
    ]);
    expect(waiting?.slice(8, 12)).toEqual(['Waiting', '', '', '']);
  });
});

describe('historyCsv for team matches', () => {
  it('writes bout wins and ippon instead of the last bout’s points', () => {
    const csv = historyCsv([
      {
        ...base,
        format: 'team',
        team: {
          bouts: [],
          tally: { red: { wins: 2, ippon: 5 }, white: { wins: 1, ippon: 3 } },
        },
      },
    ]);
    const [header, row] = parseCsv(csv).filter((r) => r.length > 1);
    const col = (name: string) => row?.[header?.indexOf(name) ?? -1];
    expect(col('Red points')).toBe('2 wins · 5 ippon');
    expect(col('White points')).toBe('1 win · 3 ippon');
    expect(col('White hansoku')).toBe('');
    expect(col('Encho')).toBe('');
  });
});
