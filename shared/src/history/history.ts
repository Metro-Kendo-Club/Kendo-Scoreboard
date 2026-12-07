import { formatShimpan, type ShimpanIds } from '../domain/shimpan.js';
import {
  SIDES,
  courtLetter,
  positionLabel,
  teamPositions,
  type BoutResult,
  type LineupMember,
  type Side,
  type Technique,
} from '../domain/types.js';
import type { MatchEvent } from '../events/events.js';
import { POINT_SYMBOLS, RESULT_LABELS, formatClock } from '../realtime/labels.js';
import type { AdminMatchDto } from '../api/admin.js';
import type { CompetitorInfo } from '../realtime/protocol.js';
import { projectMatch, undoneSeqs } from '../reducer/project.js';
import { activeBout, teamScore, type TeamTally } from '../reducer/selectors.js';
import type { BoutState, MatchState } from '../reducer/state.js';
import { endMark, fusenshoCircles } from '../realtime/view-model.js';

export interface ScoreSummary {
  red: string[];
  white: string[];
  hansoku: Record<Side, number>;
  encho: boolean;
  /**
   * The side that scored the match's first point (its first symbol), which scoreboards
   * circle. Absent in summaries made before this was tracked.
   */
  firstSide?: Side | null;
  /** Team bouts: empty circles per side for a fusensho. Absent in older summaries. */
  fusensho?: Record<Side, number>;
}

/** Point symbols per side, e.g. red ["M", "K"], white ["D"], for history and reports. */
export function scoreSummary(state: MatchState): ScoreSummary | null {
  const bout = activeBout(state);
  if (!state.loaded || !bout) return null;
  return boutScore(bout, state.rules.pointsToWin);
}

function boutScore(bout: BoutState, pointsToWin: number): ScoreSummary {
  const symbols = (side: Side) =>
    bout.points.filter((p) => p.side === side).map((p) => POINT_SYMBOLS[p.kind]);
  return {
    red: symbols('red'),
    white: symbols('white'),
    hansoku: { ...bout.hansoku },
    encho: bout.phase === 'encho',
    // Points are chronological, so the first one decides which symbol is circled.
    firstSide: bout.points[0]?.side ?? null,
    fusensho: fusenshoCircles(bout, pointsToWin),
  };
}

export interface TeamBoutSummary {
  /** Senpo, Jiho, … or Daihyosen. */
  label: string;
  red: LineupMember | null;
  white: LineupMember | null;
  score: ScoreSummary;
  /** The bout's winner once finished; null is a hikiwake or an unfinished bout. */
  winner: Side | null;
  finished: boolean;
  /** Short mark for how the bout ended: E, Hantei, ×, Fusensho… */
  endMark: string | null;
}

export interface TeamMatchSummary {
  bouts: TeamBoutSummary[];
  /** Bout wins and ippon per team over the regular bouts. */
  tally: Record<Side, TeamTally>;
}

/** Every bout of a team match with who fought it and their points, for history and reports. */
export function teamSummary(state: MatchState): TeamMatchSummary | null {
  if (state.format !== 'team' || !state.loaded || state.bouts.length === 0) return null;
  const regular = state.bouts.filter((b) => !b.daihyosen).length;
  const labels = regular === 3 || regular === 5 ? teamPositions(regular).map(positionLabel) : [];
  return {
    bouts: state.bouts.map((b, i) => ({
      label: b.daihyosen ? 'Daihyosen' : (labels[i] ?? `Bout ${i + 1}`),
      red: b.daihyosen ? (b.representatives?.red ?? null) : (state.lineup?.red[i] ?? null),
      white: b.daihyosen ? (b.representatives?.white ?? null) : (state.lineup?.white[i] ?? null),
      score: boutScore(b, state.rules.pointsToWin),
      winner: b.result?.winner ?? null,
      finished: Boolean(b.result),
      endMark: b.result ? endMark(b.result) : null,
    })),
    tally: teamScore(state),
  };
}

/** A team side's result as text: "2 wins · 5 ippon". */
export function formatTeamSide(team: TeamMatchSummary, side: Side): string {
  const t = team.tally[side];
  return `${t.wins} win${t.wins === 1 ? '' : 's'} · ${t.ippon} ippon`;
}

/** Red against white: "2–1 wins · 5–3 ippon". */
export function formatTeamTally(team: TeamMatchSummary): string {
  const { red, white } = team.tally;
  return `${red.wins}–${white.wins} wins · ${red.ippon}–${white.ippon} ippon`;
}

export interface ScoreMark {
  symbol: string;
  /** Drawn circled: the match's first point, or an empty fusensho circle (symbol ''). */
  first: boolean;
}

/**
 * A side's marks with the circled first point flagged, for renderers that draw circles.
 * A fusensho adds empty circles, as on the paper sheet.
 */
export function scoreMarks(score: ScoreSummary, side: Side): ScoreMark[] {
  const points = score[side].map((symbol, i) => ({
    symbol,
    first: i === 0 && score.firstSide === side,
  }));
  const empty = Array.from({ length: score.fusensho?.[side] ?? 0 }, () => ({
    symbol: '',
    first: true,
  }));
  return [...points, ...empty];
}

/** Unicode circled letters, for places that can only hold text (CSV, plain strings). */
const CIRCLED: Record<string, string> = { M: 'Ⓜ', K: 'Ⓚ', D: 'Ⓓ', T: 'Ⓣ', H: 'Ⓗ' };

/** A side's points as text, e.g. "Ⓜ K", or "○ ○" for a fusensho; the first point is circled. */
export function formatSideScore(score: ScoreSummary, side: Side): string {
  return scoreMarks(score, side)
    .map((m) => (m.symbol === '' ? '○' : m.first ? (CIRCLED[m.symbol] ?? m.symbol) : m.symbol))
    .join(' ');
}

/** "Ⓜ K – D", or "·" for a side with nothing scored. */
export function formatScore(score: ScoreSummary | null): string {
  if (!score) return '';
  const side = (s: Side) => formatSideScore(score, s) || '·';
  return `${side('red')} – ${side('white')}${score.encho ? ' (encho)' : ''}`;
}

export interface MatchEventView {
  seq: number;
  at: number;
  type: MatchEvent['type'];
  text: string;
  /** Reverted by a later undo. */
  undone: boolean;
  /** Added automatically (e.g. the point from a second hansoku). */
  derived: boolean;
  /**
   * Changed by an admin score correction: a point or hansoku it took off the score
   * (`undone` is false for these), or one it added. Absent otherwise.
   */
  correction?: 'removed' | 'added';
}

export interface EventContext {
  red: CompetitorInfo | null;
  white: CompetitorInfo | null;
  /** Court number for a court id, if known. */
  courtNumber?: (courtId: number) => number | null;
  /** A player's name by id, for shimpan changes. */
  personName?: (playerId: number) => string | null;
  /** A team match: score corrections name their bout. */
  team?: boolean;
}

const TECHNIQUE_NAMES = { men: 'men', kote: 'kote', do: 'do', tsuki: 'tsuki' } as const;

function who(ctx: EventContext, side: Side): string {
  const label = side === 'red' ? 'Red' : 'White';
  const c = ctx[side];
  return c ? `${label} (${c.name})` : label;
}

function signedSeconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${s > 0 ? '+' : '−'}${Math.abs(s)}s`;
}

/** A point or hansoku in a few words, e.g. "men by Red (Ana)", for score corrections. */
function markText(e: MatchEvent, ctx: EventContext): string {
  switch (e.type) {
    case 'point_scored':
      return `${TECHNIQUE_NAMES[e.payload.technique]} by ${who(ctx, e.payload.side)}`;
    case 'hansoku_given':
      return `hansoku to ${who(ctx, e.payload.side)}`;
    case 'hansoku_point':
      return `hansoku point to ${who(ctx, e.payload.side)}`;
    default:
      return lowerFirst(describeOne(e, ctx, new Map()));
  }
}

function resultText(r: BoutResult, ctx: EventContext): string {
  return r.winner === null
    ? 'hikiwake'
    : `${who(ctx, r.winner)} wins (${RESULT_LABELS[r.resultType]})`;
}

function describeOne(
  e: MatchEvent,
  ctx: EventContext,
  bySeq: Map<number, MatchEvent>,
  causedBy: (seq: number) => MatchEvent[] = () => [],
): string {
  switch (e.type) {
    case 'match_loaded': {
      const n = e.payload.courtId !== null ? ctx.courtNumber?.(e.payload.courtId) : null;
      const bouts = e.payload.format === 'team' ? `, ${e.payload.boutCount} bouts` : '';
      return `Match loaded${n ? ` on court ${courtLetter(n)}` : ''} (${formatClock(e.payload.rules.matchTimeMs)}, first to ${e.payload.rules.pointsToWin}${bouts})`;
    }
    case 'match_unloaded':
      return `${e.payload.by === 'admin' ? 'Admin' : 'Operator'} returned the match to the queue; its scores were cleared (${e.payload.note})`;
    case 'point_scored':
      return `${who(ctx, e.payload.side)} scored ${TECHNIQUE_NAMES[e.payload.technique]}`;
    case 'hansoku_given':
      return `Hansoku to ${who(ctx, e.payload.side)}`;
    case 'hansoku_point':
      return `Point to ${who(ctx, e.payload.side)} from the opponent's hansoku`;
    case 'timer_started':
      return 'Timer started';
    case 'timer_stopped':
      return 'Timer stopped';
    case 'timer_expired':
      return 'Time expired';
    case 'time_adjusted':
      return `Time adjusted ${signedSeconds(e.payload.deltaMs)}`;
    case 'time_set':
      return `Time set to ${formatClock(e.payload.ms)}`;
    case 'encho_started':
      return 'Encho started';
    case 'winner_declared':
      return `${who(ctx, e.payload.side)} declared winner by ${e.payload.resultType}: ${e.payload.reason}`;
    case 'bout_completed': {
      const r = e.payload.result;
      const bout = `Bout ${e.boutIndex + 1} finished`;
      return r.winner === null
        ? `${bout}: hikiwake (draw)`
        : `${bout}: ${who(ctx, r.winner)} wins (${RESULT_LABELS[r.resultType]})`;
    }
    case 'daihyosen_started':
      return 'Daihyosen started';
    case 'match_completed': {
      const o = e.payload.outcome;
      if (o.winner === null) return `Match finished: hikiwake${o.reason ? ` (${o.reason})` : ''}`;
      return `Match finished: ${who(ctx, o.winner)} wins (${RESULT_LABELS[o.resultType]})`;
    }
    case 'event_undone': {
      const target = bySeq.get(e.payload.targetSeq);
      return target ? `Undo: ${lowerFirst(describeOne(target, ctx, bySeq))}` : 'Undo';
    }
    case 'admin_edit':
      if (e.payload.kind === 'set_result') {
        const o = e.payload.outcome;
        return `Admin set result: ${who(ctx, o.winner)} wins${o.reason ? ` (${o.reason})` : ''}`;
      }
      if (e.payload.kind === 'score_corrected') {
        const { removed, result, outcome, note, first, ending } = e.payload;
        const marks = (list: (MatchEvent | undefined)[]) =>
          list.flatMap((x) => (x ? [markText(x, ctx)] : [])).join(', ');
        const changes = [
          removed.length ? `removed ${marks(removed.map((s) => bySeq.get(s)))}` : '',
          causedBy(e.seq).length ? `added ${marks(causedBy(e.seq))}` : '',
          first ? `first point: ${marks([bySeq.get(first)])}` : '',
        ].filter(Boolean);
        if (ending && changes.length) changes.push('how it ended');
        const res = outcome
          ? `; result: ${resultText(outcome, ctx)}`
          : result
            ? `; bout result: ${resultText(result, ctx)}`
            : '';
        const head = changes.length
          ? `Admin corrected the score${ctx.team ? ` of bout ${e.boutIndex + 1}` : ''}: ${changes.join('; ')}${res}`
          : ctx.team
            ? `Admin corrected how bout ${e.boutIndex + 1} ended${result ? `: ${resultText(result, ctx)}` : ''}${outcome ? `; result: ${resultText(outcome, ctx)}` : ''}`
            : `Admin corrected how the match ended${outcome ? `: ${resultText(outcome, ctx)}` : ''}`;
        return `${head}${note ? ` (${note})` : ''}`;
      }
      if (e.payload.kind === 'shimpan_changed') {
        const { before, after, by, note } = e.payload;
        const name = (id: number) => ctx.personName?.(id) ?? `player #${id}`;
        const was = before.shushin !== null || before.fukushin.some((x) => x !== null);
        return `${by === 'admin' ? 'Admin' : 'Operator'} noted the shimpan: ${formatShimpan(after, name)}${was ? ` (was ${formatShimpan(before, name)})` : ''}${note ? ` (${note})` : ''}`;
      }
      if (e.payload.kind === 'label_changed') {
        const { before, after, note } = e.payload;
        return `Admin ${after === null ? 'cleared the stage' : `set the stage to ${after}`}${before !== null ? ` (was ${before})` : ''}${note ? ` (${note})` : ''}`;
      }
      if (e.payload.kind === 'lineup_changed') {
        const { before, after, lineup } = e.payload;
        const labels = teamPositions(after.red.length === 3 ? 3 : 5);
        if (lineup) {
          // A correction of who fought: name the players, old and new.
          const name = (id: number | null | undefined) =>
            id == null ? 'empty' : (ctx.personName?.(id) ?? `player #${id}`);
          const changed = SIDES.flatMap((side) =>
            labels.flatMap((label, i) =>
              before[side][i] !== after[side][i]
                ? [
                    `${who(ctx, side)} ${label} ${name(after[side][i])} (was ${name(before[side][i])})`,
                  ]
                : [],
            ),
          );
          return `Admin corrected who fought: ${changed.join('; ')}${e.payload.note ? ` (${e.payload.note})` : ''}`;
        }
        const changed = SIDES.flatMap((side) => {
          const positions = labels.filter((_, i) => before[side][i] !== after[side][i]);
          return positions.length ? [`${who(ctx, side)} ${positions.join(', ')}`] : [];
        });
        return `Admin changed the lineup: ${changed.join('; ')}${e.payload.note ? ` (${e.payload.note})` : ''}`;
      }
      return `Admin changed the players${e.payload.note ? ` (${e.payload.note})` : ''}`;
  }
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Plain-language log of a match, oldest first. */
export function describeEvents(events: readonly MatchEvent[], ctx: EventContext): MatchEventView[] {
  const undone = undoneSeqs(events);
  // Without the operator's undos, only what score corrections removed is left.
  const removed = undoneSeqs(events.filter((e) => e.type !== 'event_undone'));
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const isCorrection = (seq: number | null) => {
    const e = seq === null ? undefined : bySeq.get(seq);
    return e?.type === 'admin_edit' && e.payload.kind === 'score_corrected';
  };
  const causedBy = (seq: number) => events.filter((x) => x.causedBySeq === seq);
  return events.map((e) => {
    const correction = removed.has(e.seq)
      ? 'removed'
      : isCorrection(e.causedBySeq)
        ? 'added'
        : undefined;
    return {
      seq: e.seq,
      at: e.at,
      type: e.type,
      text: describeOne(e, ctx, bySeq, causedBy),
      undone: undone.has(e.seq) && correction !== 'removed',
      derived: e.causedBySeq !== null && correction !== 'added',
      ...(correction ? { correction } : {}),
    };
  });
}

/** A match as listed in history views. */
export interface MatchHistoryDto extends AdminMatchDto {
  score: ScoreSummary | null;
  /** Team matches: every bout with its players and points. */
  team?: TeamMatchSummary | null;
}

export interface PlayerMatchDto extends MatchHistoryDto {
  /** The side this player was on. */
  side: Side;
  opponent: CompetitorInfo | null;
  /** null while the match is not finished. */
  won: boolean | null;
}

export interface PlayerHistoryDto {
  player: { id: number; name: string; dojo: string; rank: string | null };
  matches: PlayerMatchDto[];
  wins: number;
  losses: number;
}

export interface MatchLogDto {
  match: MatchHistoryDto;
  events: MatchEventView[];
}

/** A point or hansoku on a bout's score, as an admin can remove it. */
export interface ScoreLogMarkDto {
  seq: number;
  side: Side;
  type: 'point_scored' | 'hansoku_given' | 'hansoku_point';
  technique: Technique | null;
}

/** One bout's score, mark by mark, for correcting it. */
export interface ScoreLogBoutDto {
  /** Senpo, Jiho, … or Daihyosen; null in an individual match. */
  label: string | null;
  red: string | null;
  white: string | null;
  /** In the order they were scored, even when `first` was corrected to a later one. */
  marks: ScoreLogMarkDto[];
  /** Seq of the bout's first point, the one circled; null when nothing was scored. */
  first: number | null;
  /** Team bouts: how the bout ended. */
  result: BoutResult | null;
}

/** Every bout's marks still in effect, oldest first. */
export function scoreLog(events: readonly MatchEvent[], state: MatchState): ScoreLogBoutDto[] {
  const undone = undoneSeqs(events);
  const team = teamSummary(state);
  return state.bouts.map((b, i) => ({
    label: team?.bouts[i]?.label ?? null,
    red: team?.bouts[i]?.red?.name ?? null,
    white: team?.bouts[i]?.white?.name ?? null,
    first: b.points[0]?.seq ?? null,
    marks: events.flatMap((e): ScoreLogMarkDto[] => {
      if (e.boutIndex !== i || undone.has(e.seq)) return [];
      if (e.type === 'point_scored') {
        return [{ seq: e.seq, side: e.payload.side, type: e.type, technique: e.payload.technique }];
      }
      if (e.type === 'hansoku_given' || e.type === 'hansoku_point') {
        return [{ seq: e.seq, side: e.payload.side, type: e.type, technique: null }];
      }
      return [];
    }),
    result: b.result ?? null,
  }));
}

/** What a score correction would do, before it is saved. */
export interface ScoreCorrectionPreviewDto {
  /** The corrected bout's score. */
  score: ScoreSummary;
  /** Team bouts: the corrected bout's result. */
  boutResult: BoutResult | null;
  /** The match result now and after the correction. */
  before: BoutResult | null;
  after: BoutResult | null;
  /** The corrected score decides nothing; the admin must choose who wins. */
  needsWinner: boolean;
  winnerChanged: boolean;
  /** Why it cannot be saved, e.g. the winner's next match has already started. */
  blocked: string | null;
}

/** A bout's score summary, for previews of corrections. */
export const boutScoreSummary = (state: MatchState, boutIndex: number): ScoreSummary | null => {
  const b = state.bouts[boutIndex];
  return b ? boutScore(b, state.rules.pointsToWin) : null;
};

/** One kind of change made after a match started, by whom, with the reasons given. */
export interface MatchChangeNote {
  by: 'admin' | 'operator';
  /** e.g. "Score corrected (Senpo, Chuken)". */
  what: string;
  reasons: string[];
}

/** A bout as first recorded on court, where a later correction changed it. */
export interface BoutBefore {
  score: ScoreSummary;
  endMark: string | null;
}

/**
 * How the latest record of a match differs from what was recorded on court: what each
 * changed thing was before, for the report to strike through, and a note per kind of
 * change. Only changes made after the match was first loaded count.
 */
export interface MatchChanges {
  /** Per bout; null where the bout's score and end are unchanged. */
  bouts: (BoutBefore | null)[];
  /** The match result before it was changed; null when unchanged. */
  outcome: BoutResult | null;
  /** Names that were replaced: individual matches at index 0, team matches per position. */
  replaced: Record<Side, (string | null)[]>;
  /** Shimpan who were replaced, per role. */
  shimpan: { shushin: string | null; fukushin: [string | null, string | null] };
  notes: MatchChangeNote[];
}

export interface ChangesContext {
  /** A player's name by id (lineups and shimpan). */
  personName: (playerId: number) => string | null;
  /** A division entry's name by id (individual players). */
  entryName: (entryId: number) => string | null;
}

const sameScore = (a: ScoreSummary, b: ScoreSummary) =>
  JSON.stringify([a.red, a.white, a.hansoku, a.fusensho, a.encho, a.firstSide]) ===
  JSON.stringify([b.red, b.white, b.hansoku, b.fusensho, b.encho, b.firstSide]);

const sameResult = (a: BoutResult | null | undefined, b: BoutResult | null | undefined) =>
  a?.winner === b?.winner && a?.resultType === b?.resultType;

const outcomeOf = (s: MatchState): BoutResult | null => s.override ?? s.finalOutcome;

/** The latest record of a match against what was recorded on court. */
export function matchChanges(events: readonly MatchEvent[], ctx: ChangesContext): MatchChanges {
  const loadedAt = events.find((e) => e.type === 'match_loaded')?.seq ?? Infinity;
  const after = events.filter((e) => e.seq > loadedAt);
  const isFix = (e: MatchEvent) =>
    e.type === 'admin_edit' &&
    (e.payload.kind === 'score_corrected' || e.payload.kind === 'set_result');
  // Fixes and every mark they added (and the points those caused), in one ordered pass.
  const fixSeqs = new Set<number>();
  for (const e of events) {
    if (isFix(e) || (e.causedBySeq !== null && fixSeqs.has(e.causedBySeq))) fixSeqs.add(e.seq);
  }
  const latest = projectMatch(events);
  const recorded = projectMatch(events.filter((e) => !fixSeqs.has(e.seq)));

  // An individual match's one bout ends with the match result.
  const ended = (s: MatchState, i: number) =>
    s.format === 'team' ? s.bouts[i]?.result : outcomeOf(s);
  const bouts = latest.bouts.map((_, i): BoutBefore | null => {
    const now = boutScoreSummary(latest, i);
    const before = boutScoreSummary(recorded, i);
    const was = ended(recorded, i);
    if (!now || !before) return null;
    if (sameScore(now, before) && sameResult(ended(latest, i), was)) return null;
    return { score: before, endMark: was ? endMark(was) : null };
  });
  const outcome = sameResult(outcomeOf(latest), outcomeOf(recorded)) ? null : outcomeOf(recorded);

  // Net change: the first "before" against the last "after" of each kind.
  const edits = <K extends 'players_changed' | 'lineup_changed' | 'shimpan_changed'>(kind: K) =>
    after.flatMap((e) =>
      e.type === 'admin_edit' && e.payload.kind === kind
        ? [e.payload as Extract<typeof e.payload, { kind: K }>]
        : [],
    );
  const replaced: Record<Side, (string | null)[]> = { red: [], white: [] };
  const players = edits('players_changed');
  const lineups = edits('lineup_changed');
  for (const side of SIDES) {
    const p0 = players[0]?.before[side];
    const p1 = players.at(-1)?.after[side];
    if (p0 != null && p0 !== p1) replaced[side][0] = ctx.entryName(p0);
    const l0 = lineups[0]?.before[side] ?? [];
    const l1 = lineups.at(-1)?.after[side] ?? [];
    l0.forEach((id, i) => {
      if (id !== null && id !== l1[i]) replaced[side][i] = ctx.personName(id);
    });
  }
  // Noting the shimpan for the first time is not a change; replacing someone is.
  const shimpanEdits = edits('shimpan_changed');
  const final = shimpanEdits.at(-1)?.after;
  /** The last person replaced in a role who is not back in it by the end. */
  const gone = (role: (ids: ShimpanIds) => number | null) => {
    const ids = shimpanEdits.flatMap((p) => {
      const was = role(p.before);
      return was !== null && was !== role(p.after) ? [was] : [];
    });
    const last = ids.filter((id) => final && id !== role(final)).at(-1);
    return last !== undefined ? ctx.personName(last) : null;
  };
  const shimpan = {
    shushin: gone((x) => x.shushin),
    fukushin: [gone((x) => x.fukushin[0]), gone((x) => x.fukushin[1])] as [
      string | null,
      string | null,
    ],
  };

  const notes: MatchChangeNote[] = [];
  const note = (by: MatchChangeNote['by'], what: string, reason: string) => {
    const n = notes.find((x) => x.by === by && x.what === what);
    const r = reason.trim();
    if (!n) notes.push({ by, what, reasons: r ? [r] : [] });
    else if (r && !n.reasons.includes(r)) n.reasons.push(r);
  };
  const corrected: Record<string, Set<number>> = {};
  for (const e of after) {
    if (e.type === 'match_unloaded') note(e.payload.by, 'Returned to the queue', e.payload.note);
    if (e.type !== 'admin_edit') continue;
    const p = e.payload;
    if (p.kind === 'players_changed') note('admin', 'Players changed', p.note);
    if (p.kind === 'lineup_changed') {
      note('admin', p.lineup ? 'Lineup corrected' : 'Lineup changed', p.note);
    }
    if (p.kind === 'label_changed') note('admin', 'Stage changed', p.note);
    const replacedSomeone = (x: { before: ShimpanIds; after: ShimpanIds }) =>
      [x.before.shushin, ...x.before.fukushin].some(
        (id, i) => id !== null && id !== [x.after.shushin, ...x.after.fukushin][i],
      );
    if (p.kind === 'shimpan_changed' && replacedSomeone(p)) note(p.by, 'Shimpan changed', p.note);
    if (p.kind === 'set_result') note('admin', 'Result set', p.note);
    if (p.kind === 'score_corrected') {
      const marks = p.removed.length || p.first || after.some((x) => x.causedBySeq === e.seq);
      const what = marks || !p.ending ? 'Score corrected' : 'Ending corrected';
      (corrected[what] ??= new Set()).add(e.boutIndex);
      note('admin', what, p.note);
    }
  }
  // Name the corrected bouts of a team match once every correction is in.
  const team = teamSummary(latest);
  for (const [what, set] of Object.entries(corrected)) {
    const fix = notes.find((n) => n.what === what);
    if (fix && team) {
      fix.what += ` (${[...set]
        .sort((a, b) => a - b)
        .map((i) => team.bouts[i]?.label ?? `Bout ${i + 1}`)
        .join(', ')})`;
    }
  }
  return { bouts, outcome, replaced, shimpan, notes };
}
