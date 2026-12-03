import { SIDES, courtLetter, teamPositions, type Side } from '../domain/types.js';
import type { MatchEvent } from '../events/events.js';
import { POINT_SYMBOLS, RESULT_LABELS, formatClock } from '../realtime/labels.js';
import type { AdminMatchDto } from '../api/admin.js';
import type { CompetitorInfo } from '../realtime/protocol.js';
import { undoneSeqs } from '../reducer/project.js';
import { activeBout } from '../reducer/selectors.js';
import type { MatchState } from '../reducer/state.js';

export interface ScoreSummary {
  red: string[];
  white: string[];
  hansoku: Record<Side, number>;
  encho: boolean;
}

/** Point symbols per side, e.g. red ["M", "K"], white ["D"], for history and reports. */
export function scoreSummary(state: MatchState): ScoreSummary | null {
  const bout = activeBout(state);
  if (!state.loaded || !bout) return null;
  const symbols = (side: Side) =>
    bout.points.filter((p) => p.side === side).map((p) => POINT_SYMBOLS[p.kind]);
  return {
    red: symbols('red'),
    white: symbols('white'),
    hansoku: { ...bout.hansoku },
    encho: bout.phase === 'encho',
  };
}

/** "M K – D", or "–" when nothing was scored. */
export function formatScore(score: ScoreSummary | null): string {
  if (!score) return '';
  const side = (s: string[]) => (s.length ? s.join(' ') : '·');
  return `${side(score.red)} – ${side(score.white)}${score.encho ? ' (encho)' : ''}`;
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
}

export interface EventContext {
  red: CompetitorInfo | null;
  white: CompetitorInfo | null;
  /** Court number for a court id, if known. */
  courtNumber?: (courtId: number) => number | null;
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

function describeOne(e: MatchEvent, ctx: EventContext, bySeq: Map<number, MatchEvent>): string {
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
      if (e.payload.kind === 'lineup_changed') {
        const { before, after } = e.payload;
        const labels = teamPositions(after.red.length === 3 ? 3 : 5);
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
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  return events.map((e) => ({
    seq: e.seq,
    at: e.at,
    type: e.type,
    text: describeOne(e, ctx, bySeq),
    undone: undone.has(e.seq),
    derived: e.causedBySeq !== null,
  }));
}

/** A match as listed in history views. */
export interface MatchHistoryDto extends AdminMatchDto {
  score: ScoreSummary | null;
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
