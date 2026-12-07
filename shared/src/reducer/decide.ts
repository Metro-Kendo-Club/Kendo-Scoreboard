import type { ShimpanIds } from '../domain/shimpan.js';
import type { RulesConfig } from '../domain/rules.js';
import {
  opponentOf,
  type BoutResult,
  type DeclarableResultType,
  type Lineup,
  type MatchFormat,
  type Outcome,
  type Side,
  type Technique,
} from '../domain/types.js';
import type { EventType, MatchEvent, MatchEventOf } from '../events/events.js';
import { isTimerAtZero, timerValueMs } from '../timer/timer.js';
import {
  activeBout,
  boutOutcome,
  boutResult,
  canDrawBout,
  canStartDaihyosen,
  canStartEncho,
  HIKIWAKE,
  isBoutFinished,
  isDecisive,
  matchOutcome,
} from './selectors.js';
import type { MatchState } from './state.js';

/** Commands understood by the decider. Wire commands are mapped onto these by the server. */
export type MatchCommand =
  | {
      type: 'load';
      rules: RulesConfig;
      courtId: number | null;
      /** Defaults to an individual match with one bout. */
      format?: MatchFormat;
      boutCount?: number;
      lineup?: Lineup | null;
    }
  /** Take an unfinished match off its court and clear its scores. */
  | { type: 'unload'; by: 'admin' | 'operator'; note: string }
  | { type: 'score'; side: Side; technique: Technique }
  | { type: 'hansoku'; side: Side }
  | { type: 'startTimer' }
  | { type: 'stopTimer' }
  /** Issued by the server's expiry scheduler, never by a client. */
  | { type: 'expireTimer' }
  | { type: 'adjustTime'; deltaMs: number }
  | { type: 'setTime'; ms: number }
  | { type: 'undo' }
  | { type: 'startEncho' }
  | { type: 'declareWinner'; side: Side; resultType: DeclarableResultType; reason: string }
  /** Team matches: finish the current bout with its result, or as hikiwake (`draw`). */
  | { type: 'completeBout'; draw: boolean }
  /** Team matches level after every bout: add one sudden-death bout. */
  | { type: 'startDaihyosen'; red?: number | null; white?: number | null }
  | { type: 'completeMatch' }
  | { type: 'adminSetResult'; outcome: Outcome; note: string }
  /** Log a change of competitors; the match row itself is updated by the server. */
  | { type: 'adminSetPlayers'; before: EntryPair; after: EntryPair; note: string }
  /** Log a change of a team match's lineup; the match row itself is updated by the server. */
  | { type: 'adminSetLineup'; before: LineupIds; after: LineupIds; note: string }
  /** Log a change of the match's shimpan; the match row itself is updated by the server. */
  /** Log a change of the match's stage label; the match row itself is updated by the server. */
  | { type: 'adminSetLabel'; before: string | null; after: string | null; note: string }
  | {
      type: 'setShimpan';
      before: ShimpanIds;
      after: ShimpanIds;
      by: 'admin' | 'operator';
      note: string;
    }
  /**
   * Correct who fought each position of a match already on a court or finished; `lineup`
   * is `after` with names. Points and results stay with their position.
   */
  | {
      type: 'adminCorrectLineup';
      before: LineupIds;
      after: LineupIds;
      lineup: Lineup;
      note: string;
    };

export interface EntryPair {
  red: number | null;
  white: number | null;
}

/** Player id per position of each team, null where the position is empty. */
export type LineupIds = Record<Side, (number | null)[]>;

export type DecideErrorCode =
  | 'NOT_LOADED'
  | 'ALREADY_LOADED'
  | 'MATCH_COMPLETED'
  | 'MATCH_DECIDED'
  | 'TIMER_RUNNING'
  | 'TIMER_NOT_RUNNING'
  | 'TIME_EXPIRED'
  | 'NOT_EXPIRED'
  | 'NOTHING_TO_UNDO'
  | 'ENCHO_NOT_ALLOWED'
  | 'NO_OUTCOME'
  | 'MATCH_STARTED'
  | 'BOUT_COMPLETED'
  | 'BOUT_STARTED'
  | 'INVALID';

export interface DecideError {
  code: DecideErrorCode;
  message: string;
}

export type DecideResult = { ok: true; events: MatchEvent[] } | { ok: false; error: DecideError };

const fail = (code: DecideErrorCode, message: string): DecideResult => ({
  ok: false,
  error: { code, message },
});

/** Builds events with consecutive seqs, all stamped with the same server time. */
class EventBatch {
  readonly events: MatchEvent[] = [];
  constructor(
    private nextSeq: number,
    private readonly at: number,
    private readonly boutIndex: number,
  ) {}

  add<T extends EventType>(
    type: T,
    payload: MatchEventOf<T>['payload'],
    causedBySeq: number | null = null,
  ): number {
    const seq = this.nextSeq++;
    this.events.push({
      seq,
      at: this.at,
      boutIndex: this.boutIndex,
      causedBySeq,
      type,
      payload,
    } as MatchEvent);
    return seq;
  }

  result(): DecideResult {
    return { ok: true, events: this.events };
  }
}

/**
 * Validate a command against the current state and return the events to append.
 * Pure: the caller persists the events and re-projects state. `now` is server time.
 */
export function decide(state: MatchState, cmd: MatchCommand, now: number): DecideResult {
  const batch = new EventBatch(state.lastSeq + 1, now, state.activeBout);

  if (cmd.type === 'adminSetResult') {
    batch.add('admin_edit', { kind: 'set_result', outcome: cmd.outcome, note: cmd.note });
    return batch.result();
  }

  if (cmd.type === 'adminSetLabel') {
    // Allowed whatever the match's status, like the shimpan: it never touches the score.
    batch.add('admin_edit', {
      kind: 'label_changed',
      before: cmd.before,
      after: cmd.after,
      note: cmd.note,
    });
    return batch.result();
  }

  if (cmd.type === 'setShimpan') {
    // Allowed whatever the match's status: the record is often completed afterwards.
    batch.add('admin_edit', {
      kind: 'shimpan_changed',
      before: cmd.before,
      after: cmd.after,
      by: cmd.by,
      note: cmd.note,
    });
    return batch.result();
  }

  if (cmd.type === 'adminCorrectLineup') {
    if (!state.loaded || state.format !== 'team') {
      return fail('NOT_LOADED', 'Only a team match played on a court has a lineup to correct');
    }
    const size = state.lineup?.red.length ?? 0;
    if (cmd.lineup.red.length !== size || cmd.lineup.white.length !== size) {
      return fail('INVALID', 'The lineup must have one entry per position');
    }
    batch.add('admin_edit', {
      kind: 'lineup_changed',
      before: cmd.before,
      after: cmd.after,
      note: cmd.note,
      lineup: cmd.lineup,
    });
    return batch.result();
  }

  if (cmd.type === 'adminSetPlayers' || cmd.type === 'adminSetLineup') {
    const what = cmd.type === 'adminSetPlayers' ? 'Players' : 'The lineup';
    if (state.loaded || state.completed || state.override) {
      return fail('MATCH_STARTED', `${what} can only be changed before the match is loaded`);
    }
    batch.add(
      'admin_edit',
      cmd.type === 'adminSetPlayers'
        ? { kind: 'players_changed', before: cmd.before, after: cmd.after, note: cmd.note }
        : { kind: 'lineup_changed', before: cmd.before, after: cmd.after, note: cmd.note },
    );
    return batch.result();
  }

  if (cmd.type === 'unload') {
    if (state.completed || state.override)
      return fail('MATCH_COMPLETED', 'Match is already completed');
    if (!state.loaded) return fail('NOT_LOADED', 'No match is loaded');
    batch.add('match_unloaded', { by: cmd.by, note: cmd.note });
    return batch.result();
  }

  if (cmd.type === 'load') {
    if (state.completed || state.override)
      return fail('MATCH_COMPLETED', 'Match is already completed');
    if (state.loaded) return fail('ALREADY_LOADED', 'Match is already loaded');
    const format = cmd.format ?? 'individual';
    const boutCount = format === 'team' ? (cmd.boutCount ?? 0) : 1;
    if (boutCount < 1) return fail('INVALID', 'A team match needs at least one bout');
    const lineup = format === 'team' ? (cmd.lineup ?? null) : null;
    if (lineup && (lineup.red.length !== boutCount || lineup.white.length !== boutCount)) {
      return fail('INVALID', 'The lineup must have one entry per position');
    }
    batch.add('match_loaded', {
      rules: cmd.rules,
      courtId: cmd.courtId,
      format,
      boutCount,
      lineup,
    });
    return batch.result();
  }

  const bout = activeBout(state);
  if (!state.loaded || !bout) return fail('NOT_LOADED', 'No match is loaded');
  if (state.completed || state.override)
    return fail('MATCH_COMPLETED', 'Match is already completed');

  const afterLastBout = ['undo', 'completeMatch', 'startDaihyosen'];
  if (isBoutFinished(bout) && !afterLastBout.includes(cmd.type)) {
    return fail('BOUT_COMPLETED', 'Every bout is finished; confirm the team result');
  }

  const outcome = boutOutcome(bout, state.rules);
  const stopIfRunning = () => {
    if (bout.timer.running) batch.add('timer_stopped', {});
  };

  switch (cmd.type) {
    case 'score': {
      if (isDecisive(outcome)) return fail('MATCH_DECIDED', 'The match already has a winner');
      stopIfRunning();
      batch.add('point_scored', { side: cmd.side, technique: cmd.technique });
      return batch.result();
    }

    case 'hansoku': {
      if (isDecisive(outcome)) return fail('MATCH_DECIDED', 'The match already has a winner');
      stopIfRunning();
      const hansokuSeq = batch.add('hansoku_given', { side: cmd.side });
      const count = bout.hansoku[cmd.side] + 1;
      if (count % state.rules.hansokuPerPoint === 0) {
        batch.add('hansoku_point', { side: opponentOf(cmd.side) }, hansokuSeq);
      }
      return batch.result();
    }

    case 'startTimer': {
      if (bout.timer.running) return fail('TIMER_RUNNING', 'Timer is already running');
      if (isDecisive(outcome)) return fail('MATCH_DECIDED', 'The match already has a winner');
      if (isTimerAtZero(bout.timer, now))
        return fail('TIME_EXPIRED', 'No time left; adjust time first');
      batch.add('timer_started', {});
      return batch.result();
    }

    case 'stopTimer': {
      if (!bout.timer.running) return fail('TIMER_NOT_RUNNING', 'Timer is not running');
      batch.add('timer_stopped', {});
      return batch.result();
    }

    case 'expireTimer': {
      if (!bout.timer.running || !isTimerAtZero(bout.timer, now)) {
        return fail('NOT_EXPIRED', 'Timer has not expired');
      }
      batch.add('timer_expired', {});
      return batch.result();
    }

    case 'adjustTime': {
      if (cmd.deltaMs === 0) return fail('INVALID', 'Adjustment must not be zero');
      if (cmd.deltaMs < 0 && timerValueMs(bout.timer, now) === 0) {
        return fail('INVALID', 'Timer is already at zero');
      }
      batch.add('time_adjusted', { deltaMs: cmd.deltaMs });
      return batch.result();
    }

    case 'setTime': {
      if (cmd.ms < 0) return fail('INVALID', 'Time must not be negative');
      batch.add('time_set', { ms: cmd.ms });
      return batch.result();
    }

    case 'undo': {
      const target = state.undoStack.at(-1);
      if (target === undefined) return fail('NOTHING_TO_UNDO', 'Nothing to undo');
      const closed = state.bouts.findIndex((b) => b.resultSeq === target);
      if (closed >= 0 && closed !== state.activeBout && bout.started) {
        return fail(
          'BOUT_STARTED',
          'The next bout has started, so the previous bout can no longer be undone here',
        );
      }
      batch.add('event_undone', { targetSeq: target });
      return batch.result();
    }

    case 'startEncho': {
      if (!canStartEncho(state)) {
        return fail('ENCHO_NOT_ALLOWED', 'Encho needs time expired with tied points');
      }
      batch.add('encho_started', {});
      return batch.result();
    }

    case 'declareWinner': {
      if (isDecisive(outcome)) return fail('MATCH_DECIDED', 'The match already has a winner');
      const reason = cmd.reason.trim();
      if (!reason) return fail('INVALID', 'A reason is required');
      stopIfRunning();
      batch.add('winner_declared', { side: cmd.side, resultType: cmd.resultType, reason });
      return batch.result();
    }

    case 'completeBout': {
      if (state.format !== 'team') return fail('INVALID', 'Only team matches have bouts');
      if (bout.timer.running) return fail('TIMER_RUNNING', 'Stop the timer first');
      let result: BoutResult | null;
      if (cmd.draw) {
        if (!canDrawBout(state)) {
          return fail('INVALID', 'Hikiwake needs time up with equal points');
        }
        result = HIKIWAKE;
      } else {
        result = boutResult(bout, state.rules);
      }
      if (!result) return fail('NO_OUTCOME', 'The bout has no result yet');
      batch.add('bout_completed', { result });
      return batch.result();
    }

    case 'startDaihyosen': {
      if (!canStartDaihyosen(state)) {
        return fail('INVALID', 'Daihyosen needs every bout finished with the teams level');
      }
      const red = cmd.red ?? null;
      const white = cmd.white ?? null;
      for (const [side, pos] of [
        ['red', red],
        ['white', white],
      ] as const) {
        if (pos !== null && !state.lineup?.[side][pos]) {
          return fail('INVALID', 'The representative must be a member of the team');
        }
      }
      batch.add('daihyosen_started', { red, white });
      return batch.result();
    }

    case 'completeMatch': {
      const final = matchOutcome(state);
      if (!final) return fail('NO_OUTCOME', 'The match has no winner yet');
      stopIfRunning();
      batch.add('match_completed', { outcome: final });
      return batch.result();
    }
  }
}
