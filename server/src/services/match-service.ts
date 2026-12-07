import {
  DEFAULT_RULES,
  NO_SHIMPAN,
  SIDES,
  activeBout,
  boutScoreSummary,
  matchOutcome,
  parseShimpanIds,
  planScoreCorrection,
  sameShimpan,
  shimpanIdList,
  type ShimpanIds,
  decide,
  enchoOverrideSchema,
  msUntilExpiry,
  opponentOf,
  projectMatch,
  rulesConfigSchema,
  type Ack,
  type ErrorInfo,
  type LineupIds,
  type LineupMember,
  type MatchCommand,
  type MatchEvent,
  type MatchState,
  type OperatorCommand,
  type RulesConfig,
  type ScoreCorrection,
  type ScoreCorrectionPreviewDto,
  type Side,
} from '@kendo/shared';
import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import type { Db, Executor } from '../db/client.js';
import { appendMatchEvents, hasCommand, loadMatchEvents } from '../db/event-store.js';
import {
  courts,
  divisionEntries,
  divisions,
  matches,
  players,
  teamMembers,
  teams,
} from '../db/schema.js';
import { matchState, selectMatches } from './court-queries.js';
import { advanceWinner, hasStarted, sideOf } from './advance.js';
import { normalizeQueue } from './queue.js';
import { sheetOf } from './team-service.js';

export interface MatchServiceOptions {
  /** Called after any change to a court, so it can be broadcast. */
  onCourtChanged: (courtId: number | null) => void;
  now?: () => number;
  log?: { error: (obj: unknown, msg?: string) => void };
}

const err = (code: ErrorInfo['code'], message: string): { ok: false; error: ErrorInfo } => ({
  ok: false,
  error: { code, message },
});
const OK: Ack = { ok: true, data: undefined };

/** Map a wire command onto the decider's command type. */
function toMatchCommand(cmd: OperatorCommand): MatchCommand {
  switch (cmd.type) {
    case 'score':
      return { type: 'score', side: cmd.side, technique: cmd.technique };
    case 'hansoku':
      return { type: 'hansoku', side: cmd.side };
    case 'adjustTime':
      return { type: 'adjustTime', deltaMs: cmd.deltaMs };
    case 'setTime':
      return { type: 'setTime', ms: cmd.ms };
    case 'completeBout':
      return { type: 'completeBout', draw: cmd.draw };
    case 'declareWinner':
      return {
        type: 'declareWinner',
        side: cmd.side,
        resultType: cmd.resultType,
        reason: cmd.reason,
      };
    case 'startDaihyosen':
      return { type: 'startDaihyosen', red: cmd.red, white: cmd.white };
    case 'returnToQueue':
      return { type: 'unload', by: 'operator', note: cmd.reason };
    case 'setShimpan':
      throw new Error('setShimpan is not a scoring command');
    case 'startTimer':
    case 'stopTimer':
    case 'undo':
    case 'startEncho':
    case 'completeMatch':
      return { type: cmd.type };
  }
}

/**
 * Owns all match state changes: validate (decide) → persist (one transaction) →
 * schedule timer expiry → notify. Node runs this synchronously, so commands for a
 * match are naturally serialized.
 */
export class MatchService {
  private readonly expiryTimers = new Map<number, NodeJS.Timeout>();
  private readonly now: () => number;

  constructor(
    private readonly db: Db,
    private readonly opts: MatchServiceOptions,
  ) {
    this.now = opts.now ?? Date.now;
  }

  /** Load a queued match onto its court. */
  loadMatch(courtId: number, matchId: number, clientCmdId: string): Ack {
    const court = this.db.select().from(courts).where(eq(courts.id, courtId)).get();
    if (!court) return err('COURT_NOT_FOUND', 'Court not found');
    const match = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!match) return err('MATCH_NOT_FOUND', 'Match not found');
    // A retried load (e.g. the ack was lost to a reconnect) succeeds without new events.
    if (hasCommand(this.db, matchId, clientCmdId)) return OK;
    if (match.courtId !== courtId)
      return err('WRONG_MATCH', 'That match is not queued on this court');
    if (match.status === 'completed' || match.status === 'in_progress') {
      return err('WRONG_MATCH', 'That match is not waiting to be played');
    }
    const team = match.format === 'team';
    const ready = team
      ? match.redTeamId !== null && match.whiteTeamId !== null
      : match.redEntryId !== null && match.whiteEntryId !== null;
    if (!ready) {
      return err('MATCH_NOT_READY', 'Both sides must be known before this match can start');
    }
    if (court.currentMatchId !== null) {
      const current = this.db
        .select({ status: matches.status })
        .from(matches)
        .where(eq(matches.id, court.currentMatchId))
        .get();
      if (current && current.status !== 'completed') {
        return err('COURT_BUSY', 'Finish the current match before loading another');
      }
    }
    const loaded = this.apply(
      matchId,
      courtId,
      {
        type: 'load',
        rules: {
          ...this.rulesFor(match.divisionId, match.rulesOverrideJson),
          teamDrawAllowed: match.pool !== null,
        },
        courtId,
        format: match.format,
        boutCount: team ? this.teamSizeFor(match.divisionId) : 1,
        lineup: team ? (selectMatches(this.db, eq(matches.id, matchId))[0]?.lineup ?? null) : null,
      },
      clientCmdId,
    );
    return loaded;
  }

  /**
   * Note or correct a match's shushin and fukushin, in any status: before, during or after
   * the match. Logged in the match history; never touches the score.
   */
  setShimpan(
    matchId: number,
    after: ShimpanIds,
    by: 'admin' | 'operator',
    note: string,
    clientCmdId: string | null = null,
  ): Ack {
    const m = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!m) return err('MATCH_NOT_FOUND', 'Match not found');
    const ids = shimpanIdList(after).filter((x): x is number => x !== null);
    if (new Set(ids).size !== ids.length) {
      return err('VALIDATION', 'Each of the three shimpan must be a different person');
    }
    if (ids.length > 0) {
      const found = this.db
        .select({ id: players.id })
        .from(players)
        .where(and(inArray(players.id, ids), eq(players.tournamentId, m.tournamentId)))
        .all();
      if (found.length !== ids.length) {
        return err('VALIDATION', 'Some shimpan were not found in this tournament');
      }
    }
    const before = parseShimpanIds(m.shimpanJson) ?? NO_SHIMPAN;
    if (sameShimpan(before, after)) return OK;
    return this.apply(
      matchId,
      m.courtId,
      { type: 'setShimpan', before, after, by, note },
      clientCmdId,
      (tx) =>
        void tx
          .update(matches)
          .set({ shimpanJson: JSON.stringify(after) })
          .where(eq(matches.id, matchId))
          .run(),
    );
  }

  /** Admin: change a match's stage label in any status, even after it ended. Logged. */
  adminSetLabel(matchId: number, after: string | null, note: string): Ack {
    const m = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!m) return err('MATCH_NOT_FOUND', 'Match not found');
    if (m.label === after) return OK;
    return this.apply(
      matchId,
      m.courtId,
      { type: 'adminSetLabel', before: m.label, after, note },
      null,
      (tx) => void tx.update(matches).set({ label: after }).where(eq(matches.id, matchId)).run(),
    );
  }

  /** Run an operator command against the match currently loaded on the court. */
  execute(courtId: number, cmd: OperatorCommand): Ack {
    const court = this.db.select().from(courts).where(eq(courts.id, courtId)).get();
    if (!court) return err('COURT_NOT_FOUND', 'Court not found');
    if (court.currentMatchId !== cmd.matchId) {
      return err('WRONG_MATCH', 'That match is no longer loaded on this court');
    }
    if (hasCommand(this.db, cmd.matchId, cmd.clientCmdId)) return OK;
    if (cmd.type === 'setShimpan') {
      return this.setShimpan(cmd.matchId, cmd.shimpan, 'operator', '', cmd.clientCmdId);
    }
    return this.apply(cmd.matchId, courtId, toMatchCommand(cmd), cmd.clientCmdId);
  }

  /** Re-arm expiry timers after a restart; expires any timer that ran out while down. */
  recoverTimers(): void {
    const loaded = this.db
      .select({ courtId: courts.id, matchId: courts.currentMatchId })
      .from(courts)
      .where(isNotNull(courts.currentMatchId))
      .all();
    for (const { courtId, matchId } of loaded) {
      if (matchId !== null) this.scheduleExpiry(matchId, courtId, matchState(this.db, matchId));
    }
  }

  dispose(): void {
    for (const t of this.expiryTimers.values()) clearTimeout(t);
    this.expiryTimers.clear();
  }

  /** Bouts in a team match: one per position of the division's team size. */
  private teamSizeFor(divisionId: number | null): number {
    if (divisionId === null) return 5;
    const row = this.db
      .select({ teamSize: divisions.teamSize })
      .from(divisions)
      .where(eq(divisions.id, divisionId))
      .get();
    return row?.teamSize === 3 ? 3 : 5;
  }

  /** The division's rules, with this match's encho settings on top (e.g. per stage). */
  private rulesFor(divisionId: number | null, overrideJson: string | null = null): RulesConfig {
    let rules = DEFAULT_RULES;
    if (divisionId !== null) {
      const row = this.db
        .select({ rulesJson: divisions.rulesJson })
        .from(divisions)
        .where(eq(divisions.id, divisionId))
        .get();
      const parsed = rulesConfigSchema.safeParse(row ? JSON.parse(row.rulesJson) : {});
      if (parsed.success) rules = parsed.data;
    }
    const override = overrideJson ? enchoOverrideSchema.safeParse(JSON.parse(overrideJson)) : null;
    return override?.success ? { ...rules, ...override.data } : rules;
  }

  /**
   * Admin: set or correct a result. Completes the match if it was still open, and moves
   * the new winner into the next bracket match unless that one has already been played.
   */
  adminSetResult(matchId: number, winner: Side, reason: string): Ack {
    const m = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!m) return err('MATCH_NOT_FOUND', 'Match not found');
    if (m.resultType === 'bye') return err('WRONG_MATCH', 'A bye has no result to change');
    if (sideOf(m, winner) === null) {
      return err('MATCH_NOT_READY', 'That side has no competitor yet');
    }
    const blocked = this.nextMatchStarted(m, winner);
    if (blocked) return err('MATCH_STARTED', blocked);
    return this.apply(
      matchId,
      m.courtId,
      {
        type: 'adminSetResult',
        outcome: { winner, resultType: 'admin', reason },
        note: reason,
      },
      null,
    );
  }

  /**
   * Why `winner` cannot become the match's winner: the match the winner or loser moves on
   * to has started with someone else in that place. Null when nothing is in the way.
   */
  private nextMatchStarted(m: typeof matches.$inferSelect, winner: Side): string | null {
    for (const [to, side, who] of [
      [m.nextMatchId, m.nextSide, sideOf(m, winner)],
      [m.loserNextMatchId, m.loserNextSide, sideOf(m, opponentOf(winner))],
    ] as const) {
      if (to === null || side === null) continue;
      const next = this.db.select().from(matches).where(eq(matches.id, to)).get();
      if (next && hasStarted(next) && sideOf(next, side) !== who) {
        return `The next match (${next.matchNumber ?? next.id}) has already started. Correct that one first.`;
      }
    }
    return null;
  }

  /**
   * Admin: correct one bout's score in a finished match (remove points or hansoku entered
   * by mistake, add missed ones). The bout and match results are worked out again and
   * the winner moves on in the bracket, unless their next match has already started.
   * With `dryRun`, only previews what the correction would do.
   */
  adminCorrectScore(
    matchId: number,
    input: Omit<ScoreCorrection, 'note'> & { reason: string; dryRun: boolean },
  ): Ack<ScoreCorrectionPreviewDto> {
    const m = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!m) return err('MATCH_NOT_FOUND', 'Match not found');
    if (m.status !== 'completed' || m.resultType === 'bye') {
      return err('WRONG_MATCH', 'Only a finished match can have its score corrected');
    }
    const plan = planScoreCorrection(
      loadMatchEvents(this.db, matchId),
      { ...input, note: input.reason },
      this.now(),
    );
    if (!plan.ok) return { ok: false, error: plan.error };
    const before = matchOutcome(plan.before);
    const after = plan.needsWinner ? null : matchOutcome(plan.after);
    const winnerChanged = after !== null && after.winner !== (before?.winner ?? null);
    const score = boutScoreSummary(plan.after, input.boutIndex);
    if (!score) return err('VALIDATION', 'That bout was not fought in this match');
    const preview: ScoreCorrectionPreviewDto = {
      score,
      boutResult: m.format === 'team' ? (plan.after.bouts[input.boutIndex]?.result ?? null) : null,
      before,
      after,
      needsWinner: plan.needsWinner,
      winnerChanged,
      blocked: winnerChanged && after?.winner ? this.nextMatchStarted(m, after.winner) : null,
    };
    if (input.dryRun) return { ok: true, data: preview };
    if (!input.reason) return err('VALIDATION', 'A reason is required');
    if (plan.needsWinner) {
      return err('VALIDATION', 'The corrected score does not decide the match. Choose who wins.');
    }
    if (preview.blocked) return err('MATCH_STARTED', preview.blocked);
    this.persist(matchId, m.courtId, plan.events, null);
    return { ok: true, data: preview };
  }

  /** Admin: take an unfinished match off its court, back to the front of the queue. Clears its scores. */
  adminReturnToQueue(matchId: number, reason: string): Ack {
    const m = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!m) return err('MATCH_NOT_FOUND', 'Match not found');
    if (m.status !== 'in_progress') {
      return err('WRONG_MATCH', 'Only a match that is on a court can go back to the queue');
    }
    return this.apply(matchId, m.courtId, { type: 'unload', by: 'admin', note: reason }, null);
  }

  /** Admin: change or swap the competitors of a match that has not been loaded. */
  adminSetPlayers(
    matchId: number,
    redEntryId: number | null,
    whiteEntryId: number | null,
    note: string,
  ): Ack {
    const m = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!m) return err('MATCH_NOT_FOUND', 'Match not found');
    // Earlier admin edits add events too, so check the status rather than lastSeq.
    if (m.status !== 'scheduled' && m.status !== 'on_deck') {
      return err('MATCH_STARTED', 'Players can only be changed before the match is loaded');
    }
    if (m.resultType === 'bye') return err('WRONG_MATCH', 'Byes cannot be edited');
    if (m.format === 'team') {
      return err('VALIDATION', 'To change the teams, delete this match and create it again');
    }
    for (const id of [redEntryId, whiteEntryId]) {
      if (id === null) continue;
      const e = this.db.select().from(divisionEntries).where(eq(divisionEntries.id, id)).get();
      if (!e || (m.divisionId !== null && e.divisionId !== m.divisionId)) {
        return err('VALIDATION', "Players must be entered in this match's division");
      }
    }
    return this.apply(
      matchId,
      m.courtId,
      {
        type: 'adminSetPlayers',
        before: { red: m.redEntryId, white: m.whiteEntryId },
        after: { red: redEntryId, white: whiteEntryId },
        note,
      },
      null,
      (tx) =>
        void tx
          .update(matches)
          .set({ redEntryId, whiteEntryId })
          .where(eq(matches.id, matchId))
          .run(),
    );
  }

  /**
   * Admin: set who fights each position of a waiting team match. Any player in the
   * tournament may stand in (a substitute); null leaves a position empty, a fusensho for
   * the opponent. Until a team has finished a match it fights exactly as on its team
   * sheet: no swaps, substitutes or emptied positions. Changes are logged in the history.
   * A match on a court or finished is corrected instead, with a reason (`correctLineup`).
   */
  adminSetLineup(matchId: number, after: LineupIds, note: string): Ack {
    const m = this.db.select().from(matches).where(eq(matches.id, matchId)).get();
    if (!m) return err('MATCH_NOT_FOUND', 'Match not found');
    const correcting = hasStarted(m);
    if (correcting && !note.trim()) {
      return err('VALIDATION', 'Give a reason for correcting the lineup of a played match');
    }
    if (m.format !== 'team' || m.divisionId === null || !m.lineupJson) {
      return err('VALIDATION', 'Only team matches have a lineup');
    }
    const size = this.teamSizeFor(m.divisionId);
    if (after.red.length !== size || after.white.length !== size) {
      return err('VALIDATION', `The lineup must have ${size} positions per team`);
    }
    const ids = [...after.red, ...after.white].filter((x): x is number => x !== null);
    if (new Set(ids).size !== ids.length) {
      return err('VALIDATION', 'A player can only fight once in a match');
    }
    const found =
      ids.length === 0
        ? []
        : this.db
            .select({ playerId: players.id, name: players.name, rank: players.rank })
            .from(players)
            .where(and(inArray(players.id, ids), eq(players.tournamentId, m.tournamentId)))
            .all();
    if (found.length !== ids.length) {
      return err('VALIDATION', 'Some players were not found in this tournament');
    }
    const before = JSON.parse(m.lineupJson) as LineupIds;
    if (correcting) return this.correctLineup(m, before, after, found, note);
    for (const [side, teamId] of [
      ['red', m.redTeamId],
      ['white', m.whiteTeamId],
    ] as const) {
      if (teamId === null || this.hasFinishedMatch(teamId)) continue;
      const roster = this.db
        .select({ playerId: teamMembers.playerId, position: teamMembers.position })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId))
        .all();
      const sheet = Array.from(
        { length: size },
        (_, i) => roster.find((r) => r.position === i)?.playerId ?? null,
      );
      if (after[side].some((id, i) => id !== sheet[i])) {
        const name = this.db
          .select({ name: teams.name })
          .from(teams)
          .where(eq(teams.id, teamId))
          .get()?.name;
        return err(
          'VALIDATION',
          `${name ?? 'This team'} fights its first match as submitted on its team sheet. Its lineup can change once it has finished a match.`,
        );
      }
    }
    return this.apply(
      matchId,
      m.courtId,
      { type: 'adminSetLineup', before, after, note },
      null,
      (tx) =>
        void tx
          .update(matches)
          .set({ lineupJson: JSON.stringify({ red: after.red, white: after.white }) })
          .where(eq(matches.id, matchId))
          .run(),
    );
  }

  /**
   * Correct who fought each position of a match on a court or finished, e.g. a change made
   * on the day that was never entered. The first-match lock is for planning, so it does not
   * apply. Points and results keep their position; only the names change. A later match the
   * team was carried into (Winner/Loser of #N) that has not started and still has the
   * uncorrected lineup takes the corrected one.
   */
  private correctLineup(
    m: typeof matches.$inferSelect,
    before: LineupIds,
    after: LineupIds,
    people: LineupMember[],
    note: string,
  ): Ack {
    const byId = new Map(people.map((p) => [p.playerId, p]));
    const named = (ids: (number | null)[]) =>
      ids.map((id) => (id === null ? null : (byId.get(id) ?? null)));
    const same = (a: (number | null)[], b: (number | null)[]) =>
      a.length === b.length && a.every((id, i) => id === b[i]);
    if (same(before.red, after.red) && same(before.white, after.white)) return OK;
    const res = this.apply(
      m.id,
      m.courtId,
      {
        type: 'adminCorrectLineup',
        before,
        after,
        lineup: { red: named(after.red), white: named(after.white) },
        note,
      },
      null,
      (tx) =>
        void tx
          .update(matches)
          .set({ lineupJson: JSON.stringify({ red: after.red, white: after.white }) })
          .where(eq(matches.id, m.id))
          .run(),
    );
    if (!res.ok) return res;
    for (const side of SIDES) {
      const teamId = sideOf(m, side);
      if (teamId === null || same(before[side], after[side])) continue;
      for (const nextId of [m.nextMatchId, m.loserNextMatchId]) {
        const next =
          nextId === null
            ? undefined
            : this.db.select().from(matches).where(eq(matches.id, nextId)).get();
        if (!next?.lineupJson || hasStarted(next)) continue;
        const was = JSON.parse(next.lineupJson) as LineupIds;
        const at = SIDES.find((s) => sideOf(next, s) === teamId && same(was[s], before[side]));
        if (!at) continue;
        const carried = { ...was, [at]: after[side] };
        this.apply(
          next.id,
          next.courtId,
          {
            type: 'adminSetLineup',
            before: was,
            after: carried,
            note:
              m.matchNumber !== null
                ? `Lineup of match ${m.matchNumber} corrected`
                : 'Lineup of the previous match corrected',
          },
          null,
          (tx) =>
            void tx
              .update(matches)
              .set({ lineupJson: JSON.stringify(carried) })
              .where(eq(matches.id, next.id))
              .run(),
        );
      }
    }
    return OK;
  }

  /**
   * A team's sheet changed from `before`: its matches that have never been on a court take
   * the new sheet, logged as lineup changes. Before the team's first finished match every
   * such match does (it fights as on its sheet); after it, only sides still fielding the
   * old sheet, so a lineup set for one match, or carried from the last one, is kept.
   */
  followTeamSheet(teamId: number, before: (number | null)[]): void {
    const locked = !this.hasFinishedMatch(teamId);
    const waiting = this.db
      .select()
      .from(matches)
      .where(
        and(
          eq(matches.format, 'team'),
          inArray(matches.status, ['scheduled', 'on_deck']),
          or(eq(matches.redTeamId, teamId), eq(matches.whiteTeamId, teamId)),
        ),
      )
      .all();
    for (const m of waiting) {
      if (!m.lineupJson) continue;
      if (loadMatchEvents(this.db, m.id).some((e) => e.type === 'match_loaded')) continue;
      const sheet = sheetOf(this.db, teamId, this.teamSizeFor(m.divisionId));
      const same = (a: (number | null)[], b: (number | null)[]) =>
        sheet.every((_, i) => (a[i] ?? null) === (b[i] ?? null));
      const was = JSON.parse(m.lineupJson) as LineupIds;
      const after = { red: was.red, white: was.white };
      for (const side of SIDES) {
        if (sideOf(m, side) !== teamId) continue;
        if (locked || same(was[side], before)) after[side] = sheet;
      }
      if (same(after.red, was.red) && same(after.white, was.white)) continue;
      this.apply(
        m.id,
        m.courtId,
        { type: 'adminSetLineup', before: was, after, note: 'Team sheet changed' },
        null,
        (tx) =>
          void tx
            .update(matches)
            .set({ lineupJson: JSON.stringify(after) })
            .where(eq(matches.id, m.id))
            .run(),
      );
    }
  }

  /** Whether a team has finished at least one match (any result, a hikiwake included). */
  private hasFinishedMatch(teamId: number): boolean {
    return !!this.db
      .select({ id: matches.id })
      .from(matches)
      .where(
        and(
          eq(matches.status, 'completed'),
          or(eq(matches.redTeamId, teamId), eq(matches.whiteTeamId, teamId)),
        ),
      )
      .get();
  }

  private apply(
    matchId: number,
    courtId: number | null,
    cmd: MatchCommand,
    clientCmdId: string | null,
    extra?: (tx: Executor) => void,
  ): Ack {
    const state = projectMatch(loadMatchEvents(this.db, matchId));
    const result = decide(state, cmd, this.now());
    if (!result.ok) return { ok: false, error: result.error };
    this.persist(matchId, courtId, result.events, clientCmdId, extra);
    return OK;
  }

  /** Append events, keep the match row in step, re-arm the timer and notify screens. */
  private persist(
    matchId: number,
    courtId: number | null,
    events: MatchEvent[],
    clientCmdId: string | null,
    extra?: (tx: Executor) => void,
  ): void {
    const now = this.now();
    const touched = new Set<number>();
    if (courtId !== null) touched.add(courtId);
    const next = appendMatchEvents(this.db, matchId, events, {
      courtId,
      clientCmdId,
      afterAppend: (tx, s, events) => {
        extra?.(tx);
        for (const c of syncMatchRow(tx, matchId, courtId, s, events, now)) touched.add(c);
      },
    });
    if (courtId !== null) this.scheduleExpiry(matchId, courtId, next);
    for (const c of touched) this.opts.onCourtChanged(c);
    if (touched.size === 0) this.opts.onCourtChanged(null);
  }

  private scheduleExpiry(matchId: number, courtId: number, state: MatchState): void {
    const existing = this.expiryTimers.get(matchId);
    if (existing) clearTimeout(existing);
    this.expiryTimers.delete(matchId);

    const bout = activeBout(state);
    if (!bout || state.completed) return;
    const ms = msUntilExpiry(bout.timer, this.now());
    if (ms === null) return;

    const timer = setTimeout(() => {
      this.expiryTimers.delete(matchId);
      try {
        const res = this.apply(matchId, courtId, { type: 'expireTimer' }, null);
        // Fired a hair early (timer granularity): try again shortly.
        if (!res.ok && res.error.code === 'NOT_EXPIRED') {
          this.scheduleExpiry(matchId, courtId, matchState(this.db, matchId));
        }
      } catch (e) {
        this.opts.log?.error(e, 'timer expiry failed');
      }
    }, ms + 5);
    timer.unref();
    this.expiryTimers.set(matchId, timer);
  }
}

/**
 * Keep the matches/courts rows in step with lifecycle events, inside the append
 * transaction. Returns other courts whose screens need refreshing.
 */
function syncMatchRow(
  tx: Executor,
  matchId: number,
  courtId: number | null,
  state: MatchState,
  events: readonly { type: string }[],
  now: number,
): number[] {
  const touched: number[] = [];
  if (courtId !== null && events.some((e) => e.type === 'match_loaded')) {
    tx.update(matches)
      .set({ status: 'in_progress', queuePosition: null })
      .where(eq(matches.id, matchId))
      .run();
    tx.update(courts).set({ currentMatchId: matchId }).where(eq(courts.id, courtId)).run();
    normalizeQueue(tx, courtId);
  }
  if (events.some((e) => e.type === 'match_unloaded')) {
    // queuePosition -1 sorts first, so normalizeQueue puts it back at the head as on deck.
    tx.update(matches)
      .set({ status: 'scheduled', queuePosition: -1 })
      .where(eq(matches.id, matchId))
      .run();
    tx.update(courts).set({ currentMatchId: null }).where(eq(courts.currentMatchId, matchId)).run();
    if (courtId !== null) normalizeQueue(tx, courtId);
  }
  const outcome = state.override ?? state.finalOutcome;
  if (state.completed && outcome) {
    const before = tx
      .select({ status: matches.status, completedAt: matches.completedAt })
      .from(matches)
      .where(eq(matches.id, matchId))
      .get();
    tx.update(matches)
      .set({
        status: 'completed',
        winnerSide: outcome.winner,
        resultType: outcome.resultType,
        // A later correction keeps the time the match actually finished.
        completedAt: before?.completedAt ?? now,
        queuePosition: null,
      })
      .where(eq(matches.id, matchId))
      .run();
    // A match decided by the admin while still waiting leaves its court's queue.
    if (courtId !== null && before?.status !== 'in_progress' && before?.status !== 'completed') {
      normalizeQueue(tx, courtId);
    }
    touched.push(...advanceWinner(tx, matchId));
  }
  return touched;
}
