import {
  opponentOf,
  SIDES,
  type BoutEnding,
  type BoutResult,
  type ResultType,
  type Side,
  type Technique,
} from '../domain/types.js';
import type { EventType, MatchEvent, MatchEventOf } from '../events/events.js';
import type { DecideError } from './decide.js';
import { projectMatch, undoneSeqs } from './project.js';
import { boutOutcome, HIKIWAKE, scoreOf, teamOutcome } from './selectors.js';
import type { BoutState, MatchState } from './state.js';

/** A mark an admin can add to a finished bout: a point by technique, or a hansoku (▲). */
export type CorrectionMark = Technique | 'hansoku';

export interface ScoreCorrection {
  boutIndex: number;
  /** Seqs of the points and hansoku to take off the bout's score. */
  remove: number[];
  add: { side: Side; mark: CorrectionMark }[];
  /** Who wins when the corrected score no longer decides the bout or match. */
  winner?: Side | null;
  /**
   * The point that was really scored first (the circled one): a point on the bout by its
   * seq, or one of `add` by its index. Omit to keep the order the points were entered in.
   */
  first?: { seq: number } | { added: number } | null;
  /**
   * How the bout really ended, e.g. a lead at time the operator recorded as a hantei.
   * Omit to keep a declared result and work the rest out from the score.
   */
  ending?: { type: Exclude<BoutEnding, 'decision'> } | { type: 'decision'; winner: Side } | null;
  note: string;
}

export type ScoreCorrectionPlan =
  | { ok: false; error: DecideError }
  | {
      ok: true;
      /** The corrected score decides nothing; `winner` must be given before saving. */
      needsWinner: boolean;
      /** Events to append; only valid when `needsWinner` is false. */
      events: MatchEvent[];
      before: MatchState;
      after: MatchState;
    };

/** Results a score correction leaves alone: they were declared, not scored. */
const DECLARED: ReadonlySet<ResultType> = new Set<ResultType>(['decision', 'forfeit']);

const fail = (message: string): ScoreCorrectionPlan => ({
  ok: false,
  error: { code: 'INVALID', message },
});

/**
 * Work out the events that correct one bout of a finished match: removed points and
 * hansoku stop counting, added ones are appended, hansoku points follow the corrected
 * hansoku counts, and the bout and match results are worked out again from the
 * corrected score. A declared result (hantei, forfeit, fusensho) or one an admin set by
 * hand stays as it is, unless `ending` says how the bout really ended. Pure; the caller
 * appends the events.
 */
export function planScoreCorrection(
  events: readonly MatchEvent[],
  c: ScoreCorrection,
  now: number,
): ScoreCorrectionPlan {
  const before = projectMatch(events);
  if (!before.completed) return fail('Only a finished match can have its score corrected');
  const bout = before.bouts[c.boutIndex];
  if (!bout) return fail('That bout was not fought in this match');
  const firstNow = bout.points[0]?.seq;
  const reorder = c.first && !('seq' in c.first && c.first.seq === firstNow);
  const ending = c.ending ?? null;
  if (c.remove.length === 0 && c.add.length === 0 && !reorder && !ending) {
    return fail('Nothing to correct');
  }
  const team = before.format === 'team';
  if (ending && (team ? bout.result?.reason === 'Fusensho' : before.override)) {
    return fail(
      team
        ? 'A fusensho comes from the lineup; correct the lineup instead'
        : 'This result was set by hand; correct the result instead',
    );
  }
  if (ending?.type === 'hikiwake' && (!team || bout.daihyosen)) {
    return fail('Only a regular team bout can end in hikiwake');
  }

  const undone = undoneSeqs(events);
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const removed = [...new Set(c.remove)];
  for (const seq of removed) {
    const e = bySeq.get(seq);
    const mark = e?.type === 'point_scored' || e?.type === 'hansoku_given';
    if (!e || !mark || e.boutIndex !== c.boutIndex || undone.has(seq)) {
      return fail("Only points and hansoku still on this bout's score can be removed");
    }
  }

  // The correction comes first; added marks follow it with consecutive seqs.
  const seq0 = before.lastSeq + 1;
  const added: MatchEvent[] = [];
  const add = <T extends EventType>(
    type: T,
    payload: MatchEventOf<T>['payload'],
    causedBySeq: number,
  ) => {
    const seq = seq0 + 1 + added.length;
    added.push({ seq, at: now, boutIndex: c.boutIndex, causedBySeq, type, payload } as MatchEvent);
    return seq;
  };
  let first: number | undefined;
  const correction = (result: BoutResult | null, outcome: BoutResult | null): MatchEvent => ({
    seq: seq0,
    at: now,
    boutIndex: c.boutIndex,
    causedBySeq: null,
    type: 'admin_edit',
    payload: {
      kind: 'score_corrected',
      removed,
      result,
      outcome,
      note: c.note,
      ...(first ? { first } : {}),
      ...(ending ? { ending: ending.type } : {}),
    },
  });
  const boutAfter = (extra: MatchEvent[]): BoutState =>
    projectMatch([...events, correction(null, null), ...extra]).bouts[c.boutIndex] ?? bout;

  // Removing a hansoku can leave a hansoku point it no longer earns (or, removing one
  // before the second, move the point to a later hansoku): match the points to the counts.
  const perPoint = before.rules.hansokuPerPoint;
  const trimmed = boutAfter([]);
  for (const side of SIDES) {
    const owed = Math.floor(trimmed.hansoku[opponentOf(side)] / perPoint);
    const points = trimmed.points.filter((p) => p.kind === 'hansoku' && p.side === side);
    for (const p of points.slice(owed)) removed.push(p.seq);
    for (let i = points.length; i < owed; i++) add('hansoku_point', { side }, seq0);
  }

  const hansoku = { ...trimmed.hansoku };
  const addedPoints = new Map<number, number>();
  for (const [i, a] of c.add.entries()) {
    if (a.mark !== 'hansoku') {
      addedPoints.set(i, add('point_scored', { side: a.side, technique: a.mark }, seq0));
      continue;
    }
    const seq = add('hansoku_given', { side: a.side }, seq0);
    hansoku[a.side]++;
    if (hansoku[a.side] % perPoint === 0) add('hansoku_point', { side: opponentOf(a.side) }, seq);
  }

  if (reorder && c.first) {
    first = 'seq' in c.first ? c.first.seq : addedPoints.get(c.first.added);
    // Points still on the corrected bout, added ones included; hansoku are not points.
    if (first === undefined || !boutAfter(added).points.some((p) => p.seq === first)) {
      return fail('The first point must be a point on this bout, not a hansoku or a removed point');
    }
  }

  // Results from the corrected score, as if the bout went the distance: a lead wins on
  // time, a level team bout is hikiwake, and anything still undecided needs the admin.
  const corrected = boutAfter(added);
  const rules = before.rules;
  const scored = (b: BoutState) =>
    boutOutcome({ ...b, declared: null, result: null, timeExpired: true }, rules);
  const chosen: BoutResult | null = c.winner
    ? { winner: c.winner, resultType: 'admin', reason: c.note }
    : null;
  let needsWinner = false;
  const orChosen = (r: BoutResult | null) => {
    if (r) return r;
    needsWinner ||= !chosen;
    return chosen;
  };

  // How the bout ended: as the admin says, else a declared result stays, else the score.
  // An encho win an admin gave stays one while the same side is ahead.
  const was = team ? bout.result : before.finalOutcome;
  const red = scoreOf(corrected, 'red');
  const white = scoreOf(corrected, 'white');
  const ahead: Side | null = red === white ? null : red > white ? 'red' : 'white';
  const fromScore = (): BoutResult | null => {
    const r = scored(corrected);
    if (!ending && r && was?.resultType === 'encho' && r.winner === was.winner) return was;
    if (r || !team) return r;
    return corrected.daihyosen ? null : HIKIWAKE;
  };
  let ended: BoutResult | null;
  switch (ending?.type) {
    case 'decision':
      ended = { winner: ending.winner, resultType: 'decision', reason: 'Hantei' };
      break;
    case 'encho':
      if (!ahead) return fail('Encho goes to the side ahead; the score is level');
      ended = { winner: ahead, resultType: 'encho', reason: null };
      break;
    case 'hikiwake':
      if (ahead) return fail('Hikiwake needs a level score');
      ended = HIKIWAKE;
      break;
    default:
      ended = !ending && was && DECLARED.has(was.resultType) ? was : fromScore();
  }

  let result: BoutResult | null = null;
  if (team && bout.result) result = orChosen(ended);

  let outcome: BoutResult | null = null;
  if (!before.override) {
    if (team) {
      const bouts = before.bouts.map((b, i) =>
        i === c.boutIndex ? { ...corrected, result: result ?? b.result } : b,
      );
      outcome = orChosen(teamOutcome({ ...before, bouts, finalOutcome: null }));
    } else {
      outcome = orChosen(ended);
    }
  }
  const same = (a: BoutResult | null | undefined, b: BoutResult | null | undefined) =>
    a?.winner === b?.winner && a?.resultType === b?.resultType;
  if (
    ending &&
    !c.remove.length &&
    !c.add.length &&
    !reorder &&
    same(team ? result : outcome, was)
  ) {
    return fail('It already ended that way');
  }

  const planned = [correction(result, outcome), ...added];
  return {
    ok: true,
    needsWinner,
    events: planned,
    before,
    after: projectMatch([...events, ...planned]),
  };
}
