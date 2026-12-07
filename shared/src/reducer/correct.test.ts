import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '../domain/rules.js';
import { boutScoreSummary, describeEvents, matchChanges, scoreLog } from '../history/history.js';
import { planScoreCorrection, type ScoreCorrection } from './correct.js';
import { projectMatch } from './project.js';
import { matchOutcome, scoreOf, teamScore } from './selectors.js';
import { MatchHarness } from './test-harness.js';

const MIN = 60_000;

/** Plan and append a correction that must succeed without asking for a winner. */
function correct(h: MatchHarness, c: Omit<ScoreCorrection, 'note'> & { note?: string }) {
  const plan = planScoreCorrection(h.events, { note: 'Wrong match', ...c }, h.now);
  if (!plan.ok) throw new Error(plan.error.message);
  expect(plan.needsWinner).toBe(false);
  h.events.push(...plan.events);
  h.state = projectMatch(h.events);
  return plan;
}

const seqOf = (h: MatchHarness, type: string, nth = 0) =>
  h.events.filter((e) => e.type === type)[nth]!.seq;

describe('score corrections of an individual match', () => {
  /** Red wins 2–1 by men, men; white has a hansoku-point from two red hansoku. */
  function finished() {
    const h = new MatchHarness({ matchTimeMs: 3 * MIN });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeMatch' });
    return h;
  }

  it('removes a hansoku given by mistake, with the hansoku point it earned', () => {
    const h = finished();
    expect(scoreOf(h.bout, 'white')).toBe(1);
    // The first hansoku was the mistake: its point was earned by the second one.
    correct(h, { boutIndex: 0, remove: [seqOf(h, 'hansoku_given', 0)], add: [] });
    expect(h.bout.hansoku).toEqual({ red: 1, white: 0 });
    expect(scoreOf(h.bout, 'white')).toBe(0);
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'red', resultType: 'points' });
    // The original entries stay in the log.
    expect(h.events.filter((e) => e.type === 'hansoku_given')).toHaveLength(2);
  });

  it('flips the winner when the corrected score says so', () => {
    const h = finished();
    correct(h, {
      boutIndex: 0,
      remove: [seqOf(h, 'point_scored', 0), seqOf(h, 'point_scored', 1)],
      add: [{ side: 'white', mark: 'kote' }],
    });
    // White: kote + the hansoku point = 2.
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'white', resultType: 'points' });
    expect(h.state.completed).toBe(true);
  });

  it('adds a missed hansoku and its automatic point', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'hansoku', side: 'white' });
    h.ok({ type: 'score', side: 'red', technique: 'do' });
    h.ok({ type: 'completeMatch' });
    const plan = correct(h, {
      boutIndex: 0,
      remove: [],
      add: [{ side: 'white', mark: 'hansoku' }],
    });
    expect(h.bout.hansoku.white).toBe(2);
    expect(scoreOf(h.bout, 'red')).toBe(3);
    // A second correction can take the added hansoku off again, point and all.
    const added = plan.events.find((e) => e.type === 'hansoku_given')!.seq;
    correct(h, { boutIndex: 0, remove: [added], add: [] });
    expect(h.bout.hansoku.white).toBe(1);
    expect(scoreOf(h.bout, 'red')).toBe(2);
  });

  it('asks who wins when the corrected score is level', () => {
    const h = finished();
    const c = { boutIndex: 0, remove: [seqOf(h, 'point_scored', 1)], add: [], note: 'x' };
    const plan = planScoreCorrection(h.events, c, h.now);
    expect(plan.ok && plan.needsWinner).toBe(true);
    const chosen = planScoreCorrection(h.events, { ...c, winner: 'white' }, h.now);
    expect(chosen.ok && matchOutcome(chosen.after)).toMatchObject({
      winner: 'white',
      resultType: 'admin',
    });
  });

  it('keeps a declared result', () => {
    const h = new MatchHarness();
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'declareWinner', side: 'red', resultType: 'decision', reason: 'Hantei' });
    h.ok({ type: 'completeMatch' });
    correct(h, { boutIndex: 0, remove: [seqOf(h, 'hansoku_given')], add: [] });
    expect(h.bout.hansoku.red).toBe(0);
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'red', resultType: 'decision' });
  });

  it('refuses unfinished matches and marks that are not on the score', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    const c = { boutIndex: 0, remove: [seqOf(h, 'point_scored')], add: [], note: '' };
    expect(planScoreCorrection(h.events, c, h.now).ok).toBe(false);
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeMatch' });
    const loaded = { ...c, remove: [seqOf(h, 'match_loaded')] };
    expect(planScoreCorrection(h.events, loaded, h.now).ok).toBe(false);
  });

  it('shows the correction in the history, with removed marks kept', () => {
    const h = finished();
    const hansoku = seqOf(h, 'hansoku_given', 1);
    correct(h, { boutIndex: 0, remove: [hansoku], add: [{ side: 'white', mark: 'men' }] });
    const log = describeEvents(h.events, { red: null, white: null });
    expect(log.find((e) => e.seq === hansoku)).toMatchObject({
      correction: 'removed',
      undone: false,
    });
    expect(log.find((e) => e.type === 'point_scored' && e.correction === 'added')).toBeTruthy();
    expect(log.find((e) => e.type === 'admin_edit')?.text).toBe(
      'Admin corrected the score: removed hansoku to Red; added men by White; result: Red wins (Points) (Wrong match)',
    );
  });
});

describe('correcting which point was first', () => {
  /** Red kote, white men, red men: red wins 2–1, and red's kote is circled. */
  function finished() {
    const h = new MatchHarness({ matchTimeMs: 3 * MIN });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'score', side: 'white', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeMatch' });
    return h;
  }
  const summary = (h: MatchHarness) => boutScoreSummary(h.state, 0)!;

  it('moves the circle to the chosen point, also when marks are added later', () => {
    const h = finished();
    expect(summary(h)).toMatchObject({ red: ['K', 'M'], firstSide: 'red' });
    const whiteMen = seqOf(h, 'point_scored', 1);
    correct(h, { boutIndex: 0, remove: [], add: [], first: { seq: whiteMen } });
    expect(summary(h)).toMatchObject({ red: ['K', 'M'], white: ['M'], firstSide: 'white' });
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'red', resultType: 'points' });
    // A later correction appends a mark; the chosen first point stays first.
    correct(h, { boutIndex: 0, remove: [], add: [{ side: 'red', mark: 'do' }] });
    expect(summary(h)).toMatchObject({ red: ['K', 'M', 'D'], firstSide: 'white' });

    const c = matchChanges(h.events, { personName: () => null, entryName: () => null });
    expect(c.bouts[0]?.score.firstSide).toBe('red');
    const log = describeEvents(h.events, { red: null, white: null });
    expect(log.find((e) => e.type === 'admin_edit')?.text).toBe(
      'Admin corrected the score: first point: men by White; result: Red wins (Points) (Wrong match)',
    );
  });

  it("puts a red point first within red's own marks", () => {
    const h = finished();
    correct(h, { boutIndex: 0, remove: [], add: [], first: { seq: seqOf(h, 'point_scored', 2) } });
    expect(summary(h)).toMatchObject({ red: ['M', 'K'], firstSide: 'red' });
  });

  it('can make a point being added the first one', () => {
    const h = finished();
    correct(h, {
      boutIndex: 0,
      remove: [seqOf(h, 'point_scored', 2)],
      add: [
        { side: 'white', mark: 'hansoku' },
        { side: 'white', mark: 'do' },
      ],
      first: { added: 1 },
      winner: 'white',
    });
    expect(summary(h)).toMatchObject({ red: ['K'], white: ['D', 'M'], firstSide: 'white' });
  });

  it('refuses a hansoku, a removed point, or the point that is already first', () => {
    const h = new MatchHarness({ matchTimeMs: 3 * MIN });
    h.ok({ type: 'hansoku', side: 'white' });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeMatch' });
    const plan = (c: Partial<ScoreCorrection>) =>
      planScoreCorrection(h.events, { boutIndex: 0, remove: [], add: [], note: 'x', ...c }, h.now);
    const kote = seqOf(h, 'point_scored', 0);
    const men = seqOf(h, 'point_scored', 1);
    expect(plan({ first: { seq: seqOf(h, 'hansoku_given') } }).ok).toBe(false);
    expect(plan({ first: { seq: men }, remove: [men], winner: 'red' }).ok).toBe(false);
    expect(plan({ first: { added: 0 }, add: [{ side: 'red', mark: 'hansoku' }] }).ok).toBe(false);
    const same = plan({ first: { seq: kote } });
    expect(!same.ok && same.error.message).toBe('Nothing to correct');
  });

  it('works on one bout of a team match', () => {
    const h = new MatchHarness({}, false);
    h.ok({
      type: 'load',
      rules: { ...DEFAULT_RULES, enchoEnabled: false },
      courtId: 1,
      format: 'team',
      boutCount: 2,
    });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'completeMatch' });
    correct(h, { boutIndex: 1, remove: [], add: [], first: { seq: seqOf(h, 'point_scored', 3) } });
    expect(boutScoreSummary(h.state, 1)).toMatchObject({ white: ['D', 'D'], firstSide: 'white' });
    expect(boutScoreSummary(h.state, 0)).toMatchObject({ firstSide: 'red' });
    // The score log keeps the order the marks were scored in and names the first one.
    const [, bout] = scoreLog(h.events, h.state);
    expect(bout!.first).toBe(seqOf(h, 'point_scored', 3));
    expect(bout!.marks.map((m) => m.technique)).toEqual(['kote', 'do', 'do']);
  });
});

describe('score corrections of a team match', () => {
  /** Three bouts: red wins senpo 1–0 at time, chuken is hikiwake 0–0, white wins taisho 2–0. */
  function finished() {
    const h = new MatchHarness({}, false);
    h.ok({
      type: 'load',
      rules: { ...DEFAULT_RULES, matchTimeMs: 3 * MIN, enchoEnabled: false },
      courtId: 1,
      format: 'team',
      boutCount: 3,
    });
    const runOut = () => {
      h.ok({ type: 'startTimer' });
      h.advance(3 * MIN);
      h.ok({ type: 'expireTimer' });
    };
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    runOut();
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'hansoku', side: 'white' });
    runOut();
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'completeMatch' });
    return h;
  }

  it('recomputes the bout and team result when a bout is corrected', () => {
    const h = finished();
    // Wins 1–1, ippon 1–2: white.
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'white', resultType: 'team' });
    // Chuken: the hansoku belonged to red, not white, and red also scored a do.
    correct(h, {
      boutIndex: 1,
      remove: [seqOf(h, 'hansoku_given')],
      add: [
        { side: 'red', mark: 'hansoku' },
        { side: 'red', mark: 'do' },
      ],
    });
    expect(h.state.bouts[1]?.result).toMatchObject({ winner: 'red', resultType: 'time' });
    expect(teamScore(h.state)).toEqual({
      red: { wins: 2, ippon: 2 },
      white: { wins: 1, ippon: 2 },
    });
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'red', resultType: 'team' });
    // The other bouts are untouched.
    expect(h.state.bouts[2]?.result).toMatchObject({ winner: 'white', resultType: 'points' });
  });

  it('turns a won bout into hikiwake when the correction levels it', () => {
    const h = finished();
    correct(h, { boutIndex: 0, remove: [seqOf(h, 'point_scored', 0)], add: [] });
    expect(h.state.bouts[0]?.result).toMatchObject({ winner: null, resultType: 'hikiwake' });
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'white', reason: 'Wins 0–1' });
  });
});

describe('correcting how a match ended', () => {
  const ctx = { personName: () => null, entryName: () => null };

  it('turns a hantei the operator recorded into the lead at time it was', () => {
    // Red scored one men and time ran out, but the operator declared a hantei.
    const h = new MatchHarness({ matchTimeMs: 3 * MIN });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'startTimer' });
    h.advance(3 * MIN);
    h.ok({ type: 'expireTimer' });
    h.ok({ type: 'declareWinner', side: 'red', resultType: 'decision', reason: 'Hantei' });
    h.ok({ type: 'completeMatch' });

    const c = { boutIndex: 0, remove: [], add: [], note: 'Red led at time' };
    // Without an ending, a score correction keeps the declared hantei.
    expect(planScoreCorrection(h.events, c, h.now).ok).toBe(false);
    correct(h, { ...c, ending: { type: 'score' } });
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'red', resultType: 'time' });
    expect(scoreOf(h.bout, 'red')).toBe(1);

    const log = describeEvents(h.events, { red: null, white: null });
    expect(log.find((e) => e.type === 'admin_edit')?.text).toBe(
      'Admin corrected how the match ended: Red wins (Lead at time) (Red led at time)',
    );
    const changes = matchChanges(h.events, ctx);
    expect(changes.bouts[0]?.endMark).toBe('Hantei');
    expect(changes.outcome).toMatchObject({ winner: 'red', resultType: 'decision' });
    expect(changes.notes).toEqual([
      { by: 'admin', what: 'Ending corrected', reasons: ['Red led at time'] },
    ]);

    // Saying it again changes nothing; an individual match cannot end in hikiwake.
    const again = planScoreCorrection(h.events, { ...c, ending: { type: 'score' } }, h.now);
    expect(!again.ok && again.error.message).toBe('It already ended that way');
    expect(planScoreCorrection(h.events, { ...c, ending: { type: 'hikiwake' } }, h.now).ok).toBe(
      false,
    );
  });

  it('gives a hantei to the side the judges chose, even when it changes the winner', () => {
    const h = new MatchHarness();
    h.ok({ type: 'declareWinner', side: 'red', resultType: 'decision', reason: 'Hantei' });
    h.ok({ type: 'completeMatch' });
    const plan = correct(h, {
      boutIndex: 0,
      remove: [],
      add: [],
      ending: { type: 'decision', winner: 'white' },
    });
    expect(matchOutcome(plan.before)?.winner).toBe('red');
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'white', resultType: 'decision' });
  });

  it('corrects a team bout: hikiwake to hantei, a lead to encho, and back to the score', () => {
    const h = new MatchHarness({}, false);
    h.ok({
      type: 'load',
      rules: { ...DEFAULT_RULES, matchTimeMs: 3 * MIN, enchoEnabled: false, teamDrawAllowed: true },
      courtId: 1,
      format: 'team',
      boutCount: 3,
    });
    const runOut = () => {
      h.ok({ type: 'startTimer' });
      h.advance(3 * MIN);
      h.ok({ type: 'expireTimer' });
    };
    // Senpo: red 1–0 at time. Chuken: 0–0 hikiwake. Taisho: white 1–0 at time.
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    runOut();
    h.ok({ type: 'completeBout', draw: false });
    runOut();
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'score', side: 'white', technique: 'kote' });
    runOut();
    h.ok({ type: 'completeBout', draw: false });
    h.ok({ type: 'completeMatch' });
    expect(matchOutcome(h.state)).toMatchObject({ winner: null, resultType: 'hikiwake' });

    const c = { remove: [], add: [] };
    correct(h, { ...c, boutIndex: 1, ending: { type: 'decision', winner: 'white' } });
    expect(h.state.bouts[1]?.result).toMatchObject({ winner: 'white', resultType: 'decision' });
    expect(matchOutcome(h.state)).toMatchObject({ winner: 'white', reason: 'Wins 1–2' });

    // Encho and hikiwake must fit the score.
    const level = planScoreCorrection(
      h.events,
      { ...c, boutIndex: 1, ending: { type: 'encho' }, note: 'x' },
      h.now,
    );
    expect(level.ok).toBe(false);
    const lead = planScoreCorrection(
      h.events,
      { ...c, boutIndex: 0, ending: { type: 'hikiwake' }, note: 'x' },
      h.now,
    );
    expect(lead.ok).toBe(false);

    correct(h, { ...c, boutIndex: 0, ending: { type: 'encho' } });
    expect(h.state.bouts[0]?.result).toMatchObject({ winner: 'red', resultType: 'encho' });
    // A later score correction keeps the encho while red is still ahead.
    correct(h, { boutIndex: 0, remove: [], add: [{ side: 'red', mark: 'hansoku' }] });
    expect(h.state.bouts[0]?.result).toMatchObject({ winner: 'red', resultType: 'encho' });
    correct(h, { ...c, boutIndex: 0, ending: { type: 'score' } });
    expect(h.state.bouts[0]?.result).toMatchObject({ winner: 'red', resultType: 'time' });

    const notes = matchChanges(h.events, ctx).notes.map((n) => n.what);
    expect(notes).toEqual(['Ending corrected (Senpo, Chuken)', 'Score corrected (Senpo)']);
  });
});

describe('matchChanges', () => {
  const names: Record<number, string> = { 1: 'Tanaka', 2: 'Cruz', 3: 'Reyes' };
  const ctx = { personName: (id: number) => names[id] ?? null, entryName: () => null };
  const shimpan = (shushin: number | null) => ({ shushin, fukushin: [null, null] as [null, null] });

  it('keeps what was recorded on court for the report to strike through, with who and why', () => {
    const h = new MatchHarness({ matchTimeMs: 3 * MIN });
    // Noting the shimpan for the first time is not a change; replacing one is.
    h.ok({
      type: 'setShimpan',
      before: shimpan(null),
      after: shimpan(1),
      by: 'operator',
      note: '',
    });
    h.ok({ type: 'score', side: 'red', technique: 'men' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'hansoku', side: 'red' });
    h.ok({ type: 'score', side: 'red', technique: 'kote' });
    h.ok({ type: 'completeMatch' });
    correct(h, { boutIndex: 0, remove: [seqOf(h, 'hansoku_given', 0)], add: [] });
    h.ok({ type: 'setShimpan', before: shimpan(1), after: shimpan(2), by: 'admin', note: 'Sheet' });

    const c = matchChanges(h.events, ctx);
    // Before the fix white had the hansoku point and red two ▲; the winner is unchanged.
    expect(c.bouts[0]?.score).toMatchObject({ red: ['M', 'K'], white: ['H'] });
    expect(c.bouts[0]?.score.hansoku).toEqual({ red: 2, white: 0 });
    expect(c.outcome).toBeNull();
    expect(c.shimpan.shushin).toBe('Tanaka');
    expect(c.notes).toEqual([
      { by: 'admin', what: 'Score corrected', reasons: ['Wrong match'] },
      { by: 'admin', what: 'Shimpan changed', reasons: ['Sheet'] },
    ]);
  });

  it('reports nothing for a match played without changes', () => {
    const h = new MatchHarness();
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'score', side: 'white', technique: 'do' });
    h.ok({ type: 'completeMatch' });
    const c = matchChanges(h.events, ctx);
    expect(c.bouts).toEqual([null]);
    expect(c.notes).toEqual([]);
  });
});
