import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv.js';
import { planPlayerImport, readPlayerCsv } from './player-import.js';

describe('parseCsv', () => {
  it('reads a quoted field that follows a comma and a space', () => {
    expect(
      readPlayerCsv('dojo, name, rank\nIGA Kendo Club, "Romero, Jomar Paul", 3rd Dan')[0],
    ).toMatchObject({ name: 'Romero, Jomar Paul', dojo: 'IGA Kendo Club', rank: '3rd Dan' });
  });

  it('handles quotes, escaped quotes, embedded commas and newlines', () => {
    const text = 'name,dojo\r\n"Cruz, Ana","Metro ""MK"" Ken"\n"Line\nBreak",X\n';
    expect(parseCsv(text)).toEqual([
      ['name', 'dojo'],
      ['Cruz, Ana', 'Metro "MK" Ken'],
      ['Line\nBreak', 'X'],
    ]);
  });

  it('strips a BOM and detects semicolons and tabs', () => {
    expect(parseCsv('\uFEFFa;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('Name\tDojo\nAna\tMetro Ken')).toEqual([
      ['Name', 'Dojo'],
      ['Ana', 'Metro Ken'],
    ]);
  });

  it('keeps a final line without a newline and ignores nothing else', () => {
    expect(parseCsv('a,b\n1,')).toEqual([
      ['a', 'b'],
      ['1', ''],
    ]);
  });
});

describe('readPlayerCsv', () => {
  it('maps header columns by name in any order, with aliases', () => {
    const rows = readPlayerCsv(
      'Club, Full Name ,Category,Grade\nMetro Ken,Ana Reyes,Women,2 dan\n',
    );
    expect(rows).toEqual([
      { line: 2, name: 'Ana Reyes', dojo: 'Metro Ken', division: 'Women', rank: '2 dan' },
    ]);
  });

  it('reads name, dojo, division by position when there is no header', () => {
    expect(readPlayerCsv('Ana Reyes,Metro Ken\nBen  Cruz , Cebu ,Men\n\n')).toEqual([
      { line: 1, name: 'Ana Reyes', dojo: 'Metro Ken', division: null, rank: null },
      { line: 2, name: 'Ben Cruz', dojo: 'Cebu', division: 'Men', rank: null },
    ]);
  });
});

describe('planPlayerImport', () => {
  const existing = [{ id: 7, name: 'Ana Reyes', dojo: 'Metro Ken' }];
  const divisions = [{ id: 3, name: "Men's Open" }];

  it('classifies new, existing, repeated and invalid rows', () => {
    const rows = readPlayerCsv(
      [
        'name,dojo,division',
        'ana reyes,METRO KEN,',
        "Ben Cruz,Metro Ken,men's open",
        'Ben  Cruz,metro ken,',
        ',Metro Ken,',
        'Carl Lim,Metro Ken,Juniors',
        'Dina Sy,Metro Ken,juniors',
      ].join('\n'),
    );
    const plan = planPlayerImport(rows, existing, divisions);
    expect(plan.rows.map((r) => [r.line, r.status])).toEqual([
      [2, 'existing'],
      [3, 'new'],
      [4, 'repeat'],
      [5, 'invalid'],
      [6, 'new'],
      [7, 'new'],
    ]);
    expect(plan.rows[0]?.existingPlayerId).toBe(7);
    expect(plan.rows[1]?.divisionId).toBe(3);
    expect(plan.rows[4]?.divisionId).toBeNull();
    expect(plan.rows[2]?.message).toBe('Same player as line 3');
    expect(plan.counts).toEqual({ new: 3, existing: 1, repeat: 1, invalid: 1 });
    // "Juniors" and "juniors" are one new division.
    expect(plan.newDivisions).toEqual(['Juniors']);
  });
});
