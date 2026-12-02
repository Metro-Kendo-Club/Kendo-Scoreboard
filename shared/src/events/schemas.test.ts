import { describe, expect, it } from 'vitest';
import { operatorCommandSchema } from '../commands/commands.js';
import { DEFAULT_RULES, rulesConfigSchema } from '../domain/rules.js';
import { parseMatchEvent } from './events.js';

const envelope = { seq: 1, at: 1000, boutIndex: 0, causedBySeq: null };

describe('rules config', () => {
  it('fills the brief defaults', () => {
    expect(DEFAULT_RULES).toEqual({
      matchTimeMs: 300_000,
      pointsToWin: 2,
      hansokuPerPoint: 2,
      enchoEnabled: true,
      enchoTimeMs: null,
      teamDrawAllowed: false,
    });
  });

  it('rejects nonsense values', () => {
    expect(rulesConfigSchema.safeParse({ pointsToWin: 0 }).success).toBe(false);
    expect(rulesConfigSchema.safeParse({ matchTimeMs: -1 }).success).toBe(false);
    expect(rulesConfigSchema.safeParse({ enchoTimeMs: 1.5 }).success).toBe(false);
  });
});

describe('match event schema', () => {
  it('parses a valid event', () => {
    const e = parseMatchEvent({
      ...envelope,
      type: 'point_scored',
      payload: { side: 'red', technique: 'men' },
    });
    expect(e.type).toBe('point_scored');
  });

  it('rejects unknown types, bad payloads and bad envelopes', () => {
    expect(() => parseMatchEvent({ ...envelope, type: 'nope', payload: {} })).toThrow();
    expect(() =>
      parseMatchEvent({
        ...envelope,
        type: 'point_scored',
        payload: { side: 'blue', technique: 'men' },
      }),
    ).toThrow();
    expect(() =>
      parseMatchEvent({ ...envelope, seq: 0, type: 'timer_started', payload: {} }),
    ).toThrow();
  });

  it('validates admin edit kinds', () => {
    expect(() =>
      parseMatchEvent({
        ...envelope,
        type: 'admin_edit',
        payload: {
          kind: 'set_result',
          outcome: { winner: 'white', resultType: 'admin', reason: 'correction' },
          note: '',
        },
      }),
    ).not.toThrow();
    expect(() =>
      parseMatchEvent({ ...envelope, type: 'admin_edit', payload: { kind: 'delete_everything' } }),
    ).toThrow();
  });
});

describe('operator command schema', () => {
  const base = { clientCmdId: 'abcdef12-3456', matchId: 7 };

  it('accepts valid commands', () => {
    expect(
      operatorCommandSchema.parse({ ...base, type: 'score', side: 'white', technique: 'do' }),
    ).toMatchObject({ type: 'score' });
    expect(operatorCommandSchema.parse({ ...base, type: 'adjustTime', deltaMs: -5000 }).type).toBe(
      'adjustTime',
    );
  });

  it('rejects invalid commands with a clear error instead of throwing later', () => {
    const cases = [
      { ...base, type: 'score', side: 'red', technique: 'hiza' },
      { ...base, type: 'adjustTime', deltaMs: 0 },
      { ...base, type: 'setTime', ms: -1 },
      { ...base, type: 'declareWinner', side: 'red', resultType: 'points', reason: 'x' },
      { ...base, type: 'declareWinner', side: 'red', resultType: 'decision', reason: '' },
      { clientCmdId: 'short', matchId: 7, type: 'undo' },
      { ...base, matchId: -1, type: 'undo' },
      { ...base, type: 'explode' },
    ];
    for (const c of cases)
      expect(operatorCommandSchema.safeParse(c).success, JSON.stringify(c)).toBe(false);
  });
});

describe('match_loaded from before team matches', () => {
  it('reads as an individual match with one bout', () => {
    const e = parseMatchEvent({
      seq: 1,
      at: 1,
      boutIndex: 0,
      causedBySeq: null,
      type: 'match_loaded',
      payload: { rules: {}, courtId: 1 },
    });
    expect(e.type === 'match_loaded' && [e.payload.format, e.payload.boutCount]).toEqual([
      'individual',
      1,
    ]);
  });
});
