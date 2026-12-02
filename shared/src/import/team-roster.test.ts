import { describe, expect, it } from 'vitest';
import { parseNameRank, parseTeamRoster } from './team-roster.js';

describe('parseNameRank', () => {
  it('splits the last bracketed group off as the rank, including nested brackets', () => {
    expect(parseNameRank(' Chi  Señires (1st Kyu) ')).toEqual({
      name: 'Chi Señires',
      rank: '1st Kyu',
    });
    expect(parseNameRank('Jaime Filart (Mudansha (No Rank))')).toEqual({
      name: 'Jaime Filart',
      rank: 'Mudansha (No Rank)',
    });
    expect(parseNameRank('Timo (4th Dan)')).toEqual({ name: 'Timo', rank: '4th Dan' });
  });

  it('keeps names without a rank, and treats blanks as empty', () => {
    expect(parseNameRank('Emerson')).toEqual({ name: 'Emerson', rank: null });
    expect(parseNameRank('(4th Dan)')).toEqual({ name: '(4th Dan)', rank: null });
    expect(parseNameRank('   ')).toBeNull();
  });
});

describe('parseTeamRoster', () => {
  // Tab-separated, as copied from the Google Sheet.
  const sheet = [
    'Team\tSenpo\tJiho\tChuken\tFukusho\tTaisho',
    '1\tChi Señires (1st Kyu)\tPatricia Talavera (1st Dan)\tKurt Alvarez (2nd Dan)\tElvin R Villarama (3rd Dan)\tAndre Brillantes (5th Dan)',
    '4\tJaime Filart (Mudansha (No Rank))\t\tMiks lozano (3rd Dan)\tHIROAKI IDA (3rd Dan)\tWada Akinori (7th Dan)',
    '',
  ].join('\n');

  it('reads one team per row in position order, naming numbered teams', () => {
    const { teams, errors } = parseTeamRoster(sheet, 'Mixed Team');
    expect(errors).toEqual([]);
    expect(teams.map((t) => [t.line, t.name])).toEqual([
      [2, 'Mixed Team 1'],
      [3, 'Mixed Team 4'],
    ]);
    expect(teams[0]!.members.map((m) => m?.name)).toEqual([
      'Chi Señires',
      'Patricia Talavera',
      'Kurt Alvarez',
      'Elvin R Villarama',
      'Andre Brillantes',
    ]);
    // An empty jiho stays empty; the taisho keeps its position.
    expect(teams[1]!.members[1]).toBeNull();
    expect(teams[1]!.members[4]).toEqual({ name: 'Wada Akinori', rank: '7th Dan' });
  });

  it('reports repeated teams, teams without players and missing names', () => {
    const { teams, errors } = parseTeamRoster(
      'Red Dragons,Ana\nred dragons,Ben\nEmpty Team,,,\n,Carl',
    );
    expect(teams.map((t) => t.name)).toEqual(['Red Dragons']);
    expect(errors).toEqual([
      { line: 2, message: 'red dragons appears more than once' },
      { line: 3, message: 'Empty Team has no players' },
      { line: 4, message: 'Missing team name' },
    ]);
  });

  it('reads 3-person teams as senpo, chuken, taisho and rejects rows with more players', () => {
    const { teams, errors } = parseTeamRoster(
      [
        'Team\tSenpo\tChuken\tTaisho',
        '1\tAna (1st Kyu)\t\tCarl (4th Dan)',
        '2\tDan\tEli\tFe\tGia\tHal',
      ].join('\n'),
      'Team',
      3,
    );
    expect(teams).toEqual([
      {
        line: 2,
        name: 'Team 1',
        members: [{ name: 'Ana', rank: '1st Kyu' }, null, { name: 'Carl', rank: '4th Dan' }],
      },
    ]);
    expect(errors).toEqual([{ line: 3, message: 'Team 2 has more than 3 players' }]);
  });
});
