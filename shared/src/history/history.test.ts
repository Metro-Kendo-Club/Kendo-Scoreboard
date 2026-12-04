import { describe, expect, it } from 'vitest';
import { MatchHarness } from '../reducer/test-harness.js';
import { DEFAULT_RULES } from '../domain/rules.js';
import {
  describeEvents,
  formatScore,
  formatTeamTally,
  scoreMarks,
  scoreSummary,
  teamSummary,
} from './history.js';

const ctx = {
  red: { entryId: 1, playerId: 1, teamId: null, name: 'Kenji', dojo: 'Metro Ken' },
  white: { entryId: 2, playerId: 2, teamId: null, name: 'Maria', dojo: 'Metro Ken' },
  courtNumber: (id: number) => (id === 1 ? 3 : null),
};

describe('scoreSummary', () => {
  it('is null before loading and lists symbols per side', () => {
    expect(scoreSummary(new MatchHarness({}, false).state)).toBeNull();
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    const s = scoreSummary(h.state);
    expect(s).toEqual({
      red: ['M', 'K'],
      white: ['H'],
      hansoku: { red: 2, white: 0 },
      encho: false,
      firstSide: 'red',
      fusensho: { red: 0, white: 0 },
    });
    // Red's men was the match's first point, so it alone is circled.
    expect(formatScore(s)).toBe('Ⓜ K – H');
  });

  it('circles the first point whichever side scored it', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    const s = scoreSummary(h.state)!;
    expect(s.firstSide).toBe('white');
    expect(scoreMarks(s, 'white')).toEqual([{ symbol: 'K', first: true }]);
    expect(scoreMarks(s, 'red')).toEqual([{ symbol: 'M', first: false }]);
    expect(formatScore(s)).toBe('M – Ⓚ');
  });

  it('leaves summaries from before first-point tracking uncircled', () => {
    expect(
      formatScore({ red: ['M'], white: ['D'], hansoku: { red: 0, white: 0 }, encho: false }),
    ).toBe('M – D');
  });

  it('marks encho and shows empty sides', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(300_000);
    h.ok({ type: 'expireTimer' });
    h.ok({ type: 'startEncho' });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    expect(formatScore(scoreSummary(h.state))).toBe('· – Ⓓ (encho)');
  });
});

describe('describeEvents', () => {
  it('turns the log into readable lines, marking undone and derived events', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(5_000);
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'hansoku', side: 'white' });
    h.ok({ type: 'hansoku', side: 'white' });
    h.ok({ type: 'undo' });
    h.ok({ type: 'adjustTime', deltaMs: -10_000 });
    h.ok({ type: 'score', side: 'red', technique: 'do' });
    h.ok({ type: 'completeMatch' });

    const lines = describeEvents(h.events, ctx);
    expect(lines.map((l) => [l.text, l.undone, l.derived])).toEqual([
      ['Match loaded on court C (5:00, first to 2)', false, false],
      ['Timer started', false, false],
      ['Timer stopped', false, false],
      ['Red (Kenji) scored men', false, false],
      ['Hansoku to White (Maria)', false, false],
      ['Hansoku to White (Maria)', true, false],
      ["Point to Red (Kenji) from the opponent's hansoku", true, true],
      ['Undo: hansoku to White (Maria)', false, false],
      ['Time adjusted −10s', false, false],
      ['Red (Kenji) scored do', false, false],
      ['Match finished: Red (Kenji) wins (Points)', false, false],
    ]);
  });

  it('describes admin edits and declarations', () => {
    const h = new MatchHarness({}, false);
    h.ok({
      type: 'adminSetPlayers',
      before: { red: 1, white: 2 },
      after: { red: 2, white: 1 },
      note: 'swapped',
    });
    h.ok({ type: 'load', rules: h.state.rules, courtId: null });
    h.ok({ type: 'declareWinner', side: 'white', resultType: 'forfeit', reason: 'Injury' });
    h.ok({
      type: 'adminSetResult',
      outcome: { winner: 'red', resultType: 'admin', reason: 'Appeal upheld' },
      note: '',
    });
    expect(describeEvents(h.events, { red: null, white: null }).map((l) => l.text)).toEqual([
      'Admin changed the players (swapped)',
      'Match loaded (5:00, first to 2)',
      'White declared winner by forfeit: Injury',
      'Admin set result: Red wins (Appeal upheld)',
    ]);
  });
});

describe('teamSummary', () => {
  it('is null for individual matches', () => {
    expect(teamSummary(new MatchHarness().state)).toBeNull();
  });

  it('lists every bout with its position, players, points and result', () => {
    const h = new MatchHarness({}, false);
    h.ok({
      type: 'load',
      rules: { ...DEFAULT_RULES, enchoEnabled: false },
      courtId: 1,
      format: 'team',
      boutCount: 3,
    });
    // Senpo: white scores first, red wins 2-1.
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'completeBout', draw: false });
    // Chuken: 0-0 at time, no encho: hikiwake.
    h.ok({ type: 'startTimer' });
    h.advance(h.state.rules.matchTimeMs);
    h.ok({ type: 'expireTimer' });
    h.ok({ type: 'completeBout', draw: false });

    const t = teamSummary(h.state);
    expect(t?.bouts.map((b) => b.label)).toEqual(['Senpo', 'Chuken', 'Taisho']);
    expect(t?.bouts[0]).toMatchObject({
      score: { red: ['M', 'K'], white: ['D'], firstSide: 'white' },
      winner: 'red',
      finished: true,
      endMark: '✓',
    });
    expect(t?.bouts[1]).toMatchObject({ winner: null, finished: true, endMark: '×' });
    expect(t?.bouts[2]).toMatchObject({ winner: null, finished: false, endMark: null });
    expect(t && formatTeamTally(t)).toBe('1–0 wins · 2–1 ippon');
  });

  it('gives a fusensho two empty circles on the winning side only', () => {
    const h = new MatchHarness({}, false);
    const m = (playerId: number, name: string) => ({ playerId, name, rank: null });
    h.ok({
      type: 'load',
      rules: { ...DEFAULT_RULES, enchoEnabled: false },
      courtId: 1,
      format: 'team',
      boutCount: 3,
      lineup: { red: [m(1, 'A'), m(2, 'B'), m(3, 'C')], white: [m(4, 'X'), null, m(6, 'Z')] },
    });
    const chuken = teamSummary(h.state)!.bouts[1]!;
    expect(chuken.endMark).toBe('Fusensho');
    expect(scoreMarks(chuken.score, 'red')).toEqual([
      { symbol: '', first: true },
      { symbol: '', first: true },
    ]);
    expect(scoreMarks(chuken.score, 'white')).toEqual([]);
    expect(formatScore(chuken.score)).toBe('○ ○ – ·');
  });
});
