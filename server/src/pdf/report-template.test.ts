import { DEFAULT_RULES, type BracketDto, type MatchHistoryDto } from '@kendo/shared';
import { describe, expect, it } from 'vitest';
import {
  bracketStandings,
  pageSize,
  renderDivisionReport,
  scoreHtml,
  type DivisionReport,
} from './report-template.js';
import { renderScoreSheets, unplayedMatches } from './score-sheets.js';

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
    shimpan: null,
    label: null,
    recordedBy: null,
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
      rounds: [
        {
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
    expect(html).toContain('Match time 5:00 min · first to 2 · encho: sudden death');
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
    // Scores are for the results table and score sheets; the bracket shows match numbers only.
    const bracket = html.slice(html.indexOf('class="bracket"'), html.indexOf('</section>'));
    expect(bracket).toContain('>#1<');
    expect(bracket).not.toContain('class="pt');
    expect(html).toContain(
      '<td class="score"><span class="pt">M</span><span class="pt">M</span></td>',
    );
    expect(html).toContain('Not played');
  });

  it('prints the score sheets in match number order, whichever finished first', () => {
    const [a, b] = [match(1, 1, 0, 'Ana', 'Ben', 'red'), match(2, 1, 1, 'Carl', 'Dina', 'white')];
    const out = renderDivisionReport({
      tournamentName: 'Cup',
      divisionName: 'Open',
      rules: DEFAULT_RULES,
      bracket: bracketOf([a, b]),
      matches: [
        { ...b, completedAt: 1 },
        { ...a, completedAt: 2 },
      ],
      generatedAt: new Date('2026-10-19T09:00:00'),
    });
    const sheets = out.slice(out.indexOf('class="sheets"'));
    expect(sheets.indexOf('>#1<')).toBeGreaterThan(-1);
    expect(sheets.indexOf('>#1<')).toBeLessThan(sheets.indexOf('>#2<'));
  });

  it('orders the results like the sheet: white, its score, winner, red score, red', () => {
    const out = renderDivisionReport({
      tournamentName: 'Cup',
      divisionName: 'Open',
      rules: DEFAULT_RULES,
      bracket: null,
      matches: [
        {
          ...match(1, 1, 0, 'Ana', 'Ben', 'white'),
          score: {
            red: ['K'],
            white: ['M', 'D'],
            hansoku: { red: 0, white: 1 },
            encho: false,
            firstSide: 'white',
          },
        },
      ],
      generatedAt: new Date(0),
    });
    const head = out.slice(out.indexOf('<table class="results">'), out.indexOf('</thead>'));
    expect(
      head
        .replace(/\s+/g, '')
        .replace(/<[^>]+>/g, '|')
        .replace(/\|+/g, '|'),
    ).toBe('|No.|Round|White|Score|Winner|Score|Red|Result|');
    // White is left of the winner: its first point next to the winner, ▲ on the outside.
    expect(out).toContain(
      '<td class="score white"><span class="hansoku">▲</span> <span class="pt">D</span><span class="pt first">M</span></td>',
    );
    expect(out).toContain('<td class="score"><span class="pt">K</span></td>');
  });

  it('puts the shushin and fukushin in their own labelled columns', () => {
    const sp = (playerId: number, name: string) => ({ playerId, name, dojo: 'X', rank: null });
    const withShimpan = [
      { ...ms[0]!, shimpan: { shushin: sp(90, 'Tanaka'), fukushin: [sp(91, 'Cruz'), null] } },
      ms[1]!,
    ] satisfies MatchHistoryDto[];
    const out = renderDivisionReport({
      tournamentName: 'Cup',
      divisionName: 'Open',
      rules: DEFAULT_RULES,
      bracket: null,
      matches: withShimpan,
      generatedAt: new Date('2026-10-19T09:00:00'),
    });
    expect(out).toContain('<th>Shushin</th><th>Fukushin</th>');
    expect(out).toContain(
      '<td class="shimpan">Tanaka</td><td class="shimpan"><div>Cruz</div><div><span class="muted">—</span></div></td>',
    );
    expect(out).toContain('<td></td><td></td>'); // match 2: nobody noted
    expect(html).not.toContain('<th>Shushin</th>'); // no columns when no match has shimpan
  });
});

describe('the report bracket', () => {
  it('keeps the line into the next round red for whoever went through, even if they lose it', () => {
    // Ana wins her semi-final, then loses the final to Dina.
    const ms = [
      match(1, 1, 0, 'Ana', 'Ben', 'red'),
      match(2, 1, 1, 'Carl', 'Dina', 'white'),
      match(3, 2, 0, 'Ana', 'Dina', 'white'),
    ];
    const html = renderDivisionReport({
      tournamentName: 'Cup',
      divisionName: 'Open',
      rules: DEFAULT_RULES,
      bracket: bracketOf(ms),
      matches: ms,
      generatedAt: new Date(0),
    });
    const red = (kind: 'h' | 'v') => html.match(new RegExp(`class="ln ${kind} on"`, 'g'))?.length;
    // Semis: the winners' stubs and lines out (4); final: both lines in and Dina's line out (3).
    expect(red('h')).toBe(7);
    // Only the winner's half of each join: Ana and Dina in the semis, Dina in the final.
    expect(red('v')).toBe(3);
  });

  /** A match made by hand, its sides the winners (or losers) of earlier matches. */
  const handMade = (m: MatchHistoryDto, red?: number, white?: number, loser = false) => ({
    ...m,
    bracketId: null,
    round: null,
    slot: null,
    from: {
      red: red ? { id: red, matchNumber: red, loser } : null,
      white: white ? { id: white, matchNumber: white, loser } : null,
    },
  });
  const report = (matches: MatchHistoryDto[], final = false) =>
    renderDivisionReport({
      tournamentName: 'Cup',
      divisionName: 'Teams',
      rules: DEFAULT_RULES,
      bracket: null,
      matches,
      generatedAt: new Date(0),
      final,
    });

  it('draws matches made by hand as a bracket, with the fight for 3rd place below it', () => {
    const ms = [
      handMade(match(1, 1, 0, 'Ana', 'Ben', 'red')),
      handMade(match(2, 1, 1, 'Carl', 'Dina', 'white')),
      handMade(match(3, 2, 0, 'Ana', 'Dina', 'white'), 1, 2),
      handMade(match(4, 2, 0, 'Ben', 'Carl', 'white'), 1, 2, true),
    ];
    for (const html of [report(ms), report(ms, true)]) {
      const [main = '', third = ''] = html.split('<section class="bracket"').slice(1);
      expect(main).toContain('>Final<');
      expect(main).toContain('>#3<');
      expect(main).not.toContain('>#4<');
      expect(third).toContain('Fight for 3rd place');
      expect(third).toContain('>#4<');
      // Only the winner of the fight for 3rd place is 3rd, not both semi-final losers.
      const standings = html.slice(
        html.indexOf('class="standings"'),
        html.indexOf('class="bracket"'),
      );
      expect(standings.match(/>3rd</g)).toHaveLength(1);
      expect(standings).toContain('Carl');
      expect(standings).not.toContain('Ben');
    }
  });

  it('draws a side that joins a hand-made bracket later from the first column', () => {
    const ms = [
      handMade(match(1, 1, 0, 'Ana', 'Ben', 'red')),
      handMade(match(2, 2, 0, null, 'Eve'), 1),
    ];
    const main = report(ms).split('<section class="bracket"')[1] ?? '';
    expect(main).toContain('>Eve<');
    expect(main).toContain('>#2<');
    expect(main.match(/class="entrant/g)).toHaveLength(4);
  });
});

describe('scoreHtml', () => {
  it('circles only the first point of the match', () => {
    const html = scoreHtml({
      red: ['K'],
      white: ['M', 'D'],
      hansoku: { red: 0, white: 0 },
      encho: true,
      firstSide: 'white',
    });
    expect(html.match(/class="pt first"/g)).toHaveLength(1);
    expect(html).toContain('<span class="pt first">M</span><span class="pt">D</span>');
    expect(html).toContain('<span class="pt">K</span>');
    expect(html).toContain('(encho)');
    expect(scoreHtml(null)).toBe('');
  });

  it('puts H on the side awarded the point and ▲ on the side that committed each hansoku', () => {
    const html = scoreHtml({
      red: ['H'],
      white: [],
      hansoku: { red: 1, white: 2 },
      encho: false,
      firstSide: 'red',
    });
    expect(html).toBe(
      '<span class="hansoku">▲</span> <span class="pt first">H</span>' +
        '<span class="sep">–</span> <span class="hansoku">▲▲</span>',
    );
  });

  it('grows each side outward from the middle: red (left) right to left, white left to right', () => {
    const html = scoreHtml({
      red: ['M', 'K'],
      white: ['D', 'T'],
      hansoku: { red: 0, white: 0 },
      encho: false,
      firstSide: 'red',
    });
    expect(html).toBe(
      '<span class="pt">K</span><span class="pt first">M</span>' +
        '<span class="sep">–</span><span class="pt">D</span><span class="pt">T</span>',
    );
  });
});

describe('team matches in the report', () => {
  const noFouls = { red: 0, white: 0 };
  const teamMatch: MatchHistoryDto = {
    ...match(1, 1, 0, 'Metro A', 'Metro B', 'red'),
    format: 'team',
    team: {
      tally: { red: { wins: 1, ippon: 2 }, white: { wins: 0, ippon: 1 } },
      bouts: [
        {
          label: 'Senpo',
          red: { playerId: 1, name: 'Ana Reyes', rank: '1st Dan' },
          white: { playerId: 2, name: 'Ben Cruz', rank: null },
          score: {
            red: ['M', 'K'],
            white: ['D'],
            hansoku: noFouls,
            encho: false,
            firstSide: 'white',
          },
          winner: 'red',
          finished: true,
          endMark: '✓',
        },
        {
          label: 'Chuken',
          red: { playerId: 3, name: 'Carl Lim', rank: null },
          white: null,
          score: {
            red: [],
            white: [],
            hansoku: { red: 1, white: 0 },
            encho: false,
            firstSide: null,
          },
          winner: null,
          finished: true,
          endMark: '×',
        },
      ],
    },
  };
  const html = renderDivisionReport({
    tournamentName: 'Cup',
    divisionName: 'Teams',
    rules: DEFAULT_RULES,
    bracket: null,
    matches: [teamMatch],
    generatedAt: new Date('2026-10-19T09:00:00'),
  });

  it('shows bout wins and ippon instead of one bout score', () => {
    expect(html).toContain('<td class="score white">0 wins · 1 ippon</td>');
    expect(html).toContain('<td class="score">1 win · 2 ippon</td>');
  });

  it('lists every position with both players and their points', () => {
    expect(html).toContain('Score sheets');
    expect(html).toContain('>Senpo<');
    expect(html).toContain('Ana Reyes <span class="dojo">1st Dan</span>');
    expect(html).toContain('Ben Cruz');
    // Red's marks read outward from the middle: its later point first.
    expect(html).toContain('<span class="pt">K</span><span class="pt">M</span>');
    expect(html).toContain('<span class="pt first">D</span>');
    expect(html).toContain('<td class="player red won">Ana Reyes');
    expect(html).toContain('>Chuken<');
    expect(html).toContain('>×<');
    expect(html).toContain('<td class="fouls red">▲</td>');
  });

  const withChanges: DivisionReport = {
    tournamentName: 'Cup',
    divisionName: 'Teams',
    rules: DEFAULT_RULES,
    bracket: null,
    matches: [
      {
        ...teamMatch,
        changes: {
          bouts: [
            {
              score: { red: ['M'], white: ['D'], hansoku: { red: 0, white: 1 }, encho: false },
              endMark: '✓',
            },
            null,
          ],
          outcome: { winner: 'white', resultType: 'team', reason: null },
          replaced: { red: [null, 'Old Lim'], white: [] },
          shimpan: { shushin: null, fukushin: [null, null] },
          notes: [{ by: 'admin', what: 'Score corrected (Senpo)', reasons: ['Wrong bout'] }],
        },
      },
    ],
    generatedAt: new Date(0),
  };

  it('strikes through what a later change replaced and says who changed it and why', () => {
    const changed = renderDivisionReport(withChanges);
    expect(changed).toContain('<s class="was">Old Lim</s> Carl Lim');
    // Red's points before the fix, struck through, then the latest.
    expect(changed).toContain('<s class="was"><span class="pt">M</span></s>');
    expect(changed).toContain(
      '<td class="fouls">\n<div class="was-line"><s class="was">▲</s></div></td>'.replace('\n', ''),
    );
    expect(changed).toContain('<s class="was">Metro B (Team result)</s> Metro A');
    expect(changed).toContain('<b>Admin</b>: Score corrected (Senpo) — Wrong bout');
    expect(changed).toContain('<span class="changed">· changed</span>');
  });

  it('shows only the latest values in the final results version', () => {
    const final = renderDivisionReport({ ...withChanges, final: true });
    expect(final).toContain('Final results');
    expect(final).toContain('<td class="player red">Carl Lim');
    expect(final).toContain('Winner</span> Metro A (Points)</span>');
    expect(final).toContain('<td class="fouls"></td>');
    for (const gone of [
      'Old Lim',
      'Metro B (Team result)',
      'class="was',
      'Score corrected',
      'Wrong bout',
      '· changed',
      'Struck through',
    ]) {
      expect(final).not.toContain(gone);
    }
  });
});

describe('renderScoreSheets', () => {
  const done = match(1, 1, 0, 'Sato', 'Ito', 'red');
  const courtB = { ...match(2, 1, 1, 'Kato', 'Mori'), courtNumber: 2 };
  const final = {
    ...match(3, 2, 0, null, null),
    matchNumber: 6,
    courtNumber: 1,
    queuePosition: 0,
    from: {
      red: { id: 1, matchNumber: 1, loser: false },
      white: { id: 2, matchNumber: 2, loser: false },
    },
  };
  // On court now, so it has left the queue (queuePosition null) but must not go to the back.
  const live: MatchHistoryDto = {
    ...match(5, 1, 0, 'Abe', 'Ono'),
    courtNumber: 1,
    status: 'in_progress',
  };
  const teams: MatchHistoryDto = {
    ...match(4, 1, 0, 'Metro A', 'Rizal B'),
    format: 'team',
    roundLabel: 'Round 1',
    pool: 'Pool A',
    lineup: {
      red: [{ playerId: 7, name: 'Tanaka', rank: '3 dan' }, null, null],
      white: [null, null, null],
    },
  };
  const html = renderScoreSheets({
    tournamentName: 'Metro Ken Cup',
    divisionName: 'Open',
    rules: DEFAULT_RULES,
    teamSize: 5,
    format: 'individual',
    matches: [done, courtB, final, teams, live],
    generatedAt: new Date(0),
  });

  it('covers only unfinished matches, court by court in match number order', () => {
    expect(unplayedMatches([done, courtB, final, teams, live]).map((m) => m.id)).toEqual([
      5, 3, 2, 4,
    ]);
    expect(html).not.toContain('Sato');
    expect(html).toContain('4 matches not played yet');
    expect(html).toContain('On court now');
    // A new page for court B, and one for the team match.
    expect(html.match(/class="sheet new-page"/g)).toHaveLength(2);
  });

  it('names sides that are not decided yet by the match they come from', () => {
    expect(html).toContain('Winner of #1');
    expect(html).toContain('Winner of #2');
  });

  it('gives team matches a row per position of their lineup and a daihyosen row', () => {
    const sheet = html.slice(html.indexOf('#4'));
    expect(sheet).toContain('Metro A');
    expect(sheet).toContain('Tanaka');
    for (const pos of ['Senpo', 'Chuken', 'Taisho', 'Daihyosen']) expect(sheet).toContain(pos);
    expect(sheet).not.toContain('Jiho');
    expect(sheet).toContain('Hikiwake');
  });

  it('prints a page of blank sheets in the division format when asked', () => {
    const blank = renderScoreSheets({
      tournamentName: 'Metro Ken Cup',
      divisionName: 'Teams',
      rules: DEFAULT_RULES,
      teamSize: 3,
      format: 'team',
      blank: true,
      matches: [courtB, teams],
      generatedAt: new Date(0),
    });
    expect(blank.match(/<article/g)).toHaveLength(1);
    expect(blank).not.toContain('Kato');
    expect(blank).not.toContain('Metro A');
    for (const pos of ['Senpo', 'Chuken', 'Taisho', 'Daihyosen', 'Hikiwake']) {
      expect(blank).toContain(pos);
    }
    expect(blank).not.toContain('Jiho');
  });
});
