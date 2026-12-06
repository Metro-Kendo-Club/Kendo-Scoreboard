import {
  opponentOf,
  SIDES,
  type BoutResult,
  type ResultType,
  type Side,
  type Technique,
} from '../domain/types.js';
import type { EventType, MatchEvent, MatchEventOf } from '../events/events.js';
import type { DecideError } from './decide.js';
import { projectMatch, undoneSeqs } from './project.js';
import { boutOutcome, HIKIWAKE, teamOutcome } from './selectors.js';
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
 * hand stays as it is. Pure; the caller appends the events.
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
  if (c.remove.length === 0 && c.add.length === 0) return fail('Nothing to correct');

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
  const correction = (result: BoutResult | null, outcome: BoutResult | null): MatchEvent => ({
    seq: seq0,
    at: now,
    boutIndex: c.boutIndex,
    causedBySeq: null,
    type: 'admin_edit',
    payload: { kind: 'score_corrected', removed, result, outcome, note: c.note },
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
  for (const a of c.add) {
    if (a.mark !== 'hansoku') {
      add('point_scored', { side: a.side, technique: a.mark }, seq0);
      continue;
    }
    const seq = add('hansoku_given', { side: a.side }, seq0);
    hansoku[a.side]++;
    if (hansoku[a.side] % perPoint === 0) add('hansoku_point', { side: opponentOf(a.side) }, seq);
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

  let result: BoutResult | null = null;
  if (before.format === 'team' && bout.result) {
    result = DECLARED.has(bout.result.resultType)
      ? bout.result
      : (scored(corrected) ?? (corrected.daihyosen ? orChosen(null) : HIKIWAKE));
  }

  let outcome: BoutResult | null = null;
  if (!before.override) {
    if (before.format === 'team') {
      const bouts = before.bouts.map((b, i) =>
        i === c.boutIndex ? { ...corrected, result: result ?? b.result } : b,
      );
      outcome = orChosen(teamOutcome({ ...before, bouts, finalOutcome: null }));
    } else {
      const kept = before.finalOutcome;
      outcome = kept && DECLARED.has(kept.resultType) ? kept : orChosen(scored(corrected));
    }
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
