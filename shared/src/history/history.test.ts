import { describe, expect, it } from 'vitest';
import { MatchHarness } from '../reducer/test-harness.js';
import { describeEvents, formatScore, scoreSummary } from './history.js';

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
    });
    expect(formatScore(s)).toBe('M K – H');
  });

  it('marks encho and shows empty sides', () => {
    const h = new MatchHarness();
    h.ok({ type: 'startTimer' });
    h.advance(300_000);
    h.ok({ type: 'expireTimer' });
    h.ok({ type: 'startEncho' });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    expect(formatScore(scoreSummary(h.state))).toBe('· – D (encho)');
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
