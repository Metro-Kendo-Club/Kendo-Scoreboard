import {
  RESULT_LABELS,
  courtLetter,
  formatClock,
  formatTeamSide,
  layoutKnockout,
  scoreMarks,
  type BracketDto,
  type CompetitorInfo,
  type BoutResult,
  type MatchChanges,
  type MatchHistoryDto,
  type RulesConfig,
  type ScoreSummary,
  type Shimpan,
  type ShimpanPerson,
  type Side,
} from '@kendo/shared';
import { SHEET_CSS } from './sheet-style.js';

/** A match in the report, with what changed after it started (absent when unknown). */
export type ReportMatch = MatchHistoryDto & { changes?: MatchChanges | null };

export interface DivisionReport {
  tournamentName: string;
  /** The tournament's head referee, if noted. */
  shimpanCho?: ShimpanPerson | null;
  divisionName: string;
  rules: RulesConfig;
  bracket: BracketDto | null;
  /** Every real match in the division (bracket and stand-alone), no byes. */
  matches: ReportMatch[];
  generatedAt: Date;
  /** Only the final results: no struck-through old values, change lists or "· changed". */
  final?: boolean;
}

export interface Standings {
  first: CompetitorInfo | null;
  second: CompetitorInfo | null;
  /** Kendo usually awards two bronzes: both semi-final losers. */
  third: CompetitorInfo[];
}

const loser = (m: MatchHistoryDto) =>
  m.status === 'completed' && m.winnerSide ? (m.winnerSide === 'red' ? m.white : m.red) : null;
const winner = (m: MatchHistoryDto) =>
  m.status === 'completed' && m.winnerSide ? m[m.winnerSide] : null;

/** A place in the drawn bracket: a match, or a bye or a match not created yet. */
type DrawMatch = Pick<
  MatchHistoryDto,
  'id' | 'matchNumber' | 'slot' | 'status' | 'winnerSide' | 'resultType' | 'red' | 'white'
>;

/** The bracket as drawn: a generated one, or matches made by hand laid out as one. */
interface Draw {
  rounds: { label: string; matches: DrawMatch[] }[];
  /** Fights for 3rd place, drawn below the bracket. */
  thirdPlace?: MatchHistoryDto[];
}

/**
 * Matches made by hand (not in a pool) as a bracket, laid out like the Brackets page. A
 * side that enters after the first round is drawn from the first column through byes, and
 * a place nobody has created a match for yet is drawn empty. null when they are not a knockout.
 */
function handMadeDraw(matches: MatchHistoryDto[]): Draw | null {
  const layout = layoutKnockout(matches.filter((m) => m.bracketId === null && m.pool === null));
  if (!layout) return null;
  const cells = layout.rounds.map((r) => new Map(r.cells.map((c) => [c.slot, c])));
  const rounds: DrawMatch[][] = layout.rounds.map(() => []);
  let fake = 0;
  const place = (ri: number, m: Omit<DrawMatch, 'id'> & { id?: number }) =>
    rounds[ri]?.push({ ...m, id: m.id ?? --fake });
  /** One competitor going through byes from the first column to round `ri`. */
  const byes = (ri: number, slot: number, c: CompetitorInfo | null) => {
    for (let r = ri, s = slot; r >= 0; r--, s *= 2) {
      place(r, {
        matchNumber: null,
        slot: s,
        status: 'completed',
        winnerSide: 'red',
        resultType: 'bye',
        red: c,
        white: null,
      });
    }
  };
  const visit = (ri: number, slot: number) => {
    const cell = cells[ri]?.get(slot);
    const m = cell?.match;
    place(
      ri,
      m
        ? { ...m, slot }
        : {
            matchNumber: null,
            slot,
            status: 'scheduled',
            winnerSide: null,
            resultType: null,
            red: null,
            white: null,
          },
    );
    if (ri === 0) return;
    (['red', 'white'] as const).forEach((side, j) => {
      if (cells[ri - 1]?.has(2 * slot + j)) visit(ri - 1, 2 * slot + j);
      else byes(ri - 1, 2 * slot + j, m?.[side] ?? null);
    });
  };
  visit(layout.rounds.length - 1, 0);
  return {
    rounds: layout.rounds.map((r, i) => ({
      label: r.label,
      matches: (rounds[i] ?? []).sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0)),
    })),
    thirdPlace: layout.losers,
  };
}

/**
 * Medal positions from a finished (or partly finished) bracket. With a fight for 3rd place,
 * its winner is 3rd; otherwise both semi-final losers are.
 */
export function bracketStandings(bracket: Draw, matches: MatchHistoryDto[]): Standings | null {
  const byId = new Map(matches.map((m) => [m.id, m]));
  const finalRound = bracket.rounds.at(-1);
  const final = finalRound?.matches[0] ? byId.get(finalRound.matches[0].id) : undefined;
  if (!final || final.status !== 'completed') return null;
  const thirdPlace = bracket.thirdPlace ?? [];
  const semis = bracket.rounds.length >= 2 ? (bracket.rounds.at(-2)?.matches ?? []) : [];
  return {
    first: winner(final),
    second: loser(final),
    third: (thirdPlace.length > 0
      ? thirdPlace.map((m) => byId.get(m.id)).map((m) => m && winner(m))
      : semis.map((s) => byId.get(s.id)).map((s) => s && loser(s))
    ).filter((c): c is CompetitorInfo => !!c),
  };
}

export const esc = (s: string | null | undefined) =>
  (s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

/** Page size in mm that fits the bracket: A4/A3 landscape, A3 portrait, or taller. */
export function pageSize(bracket: Draw | null): { width: number; height: number } {
  const rows = (bracket?.rounds[0]?.matches.length ?? 0) + (bracket?.thirdPlace?.length ?? 0) * 1.5;
  const needed = 45 + rows * 2 * ROW;
  if (needed <= 190) return { width: 297, height: 210 };
  if (needed <= 277) return { width: 420, height: 297 };
  if (needed <= 400) return { width: 297, height: 420 };
  return { width: 297, height: Math.ceil(needed + 20) };
}

/** "Match time 2:00 min · first to 2 · encho 1:00 min": times say they are minutes. */
export function rulesLine(r: RulesConfig): string {
  const encho = !r.enchoEnabled
    ? 'no encho'
    : r.enchoTimeMs === null
      ? 'encho: sudden death'
      : `encho ${formatClock(r.enchoTimeMs)} min`;
  return `Match time ${formatClock(r.matchTimeMs)} min · first to ${r.pointsToWin} · ${encho}`;
}

/** The name, the club smaller on its own line below it; `before`/`after` sit on the name's line. */
function name(c: CompetitorInfo | null, fallback: string, before = '', after = ''): string {
  if (!c) return `<div>${before}<span class="muted">${esc(fallback)}</span>${after}</div>`;
  return `<div>${before}${esc(c.name)}${after}</div>${c.dojo ? `<div class="club">${esc(c.dojo)}</div>` : ''}`;
}

/** Height of one entrant's row in the bracket, in mm. */
const ROW = 7;
const HEAD = 6;
/** Widths of the bracket's entrants column and its winner box, in mm. */
const L = 58;
const WIN = 40;

/** An entrant in the bracket's first column: the name, the club smaller below it. */
function entrantHtml(c: CompetitorInfo | null, bye: boolean): string {
  if (!c) return `<div class="nm muted">${bye ? 'bye' : 'TBD'}</div>`;
  return `<div class="nm">${esc(c.name)}</div>${c.dojo ? `<div class="club">${esc(c.dojo)}</div>` : ''}`;
}

/**
 * The bracket as a draw sheet: entrants listed down the left, joined by lines round by
 * round. The lines of whoever goes through are red; the rest stay gray.
 */
function bracketHtml(bracket: Draw, width: number, winnerLabel = 'Winner'): string {
  const first = bracket.rounds[0]?.matches ?? [];
  if (first.length === 0) return '';
  const rounds = bracket.rounds.length;
  const W = (width - L - WIN) / rounds;
  const out: string[] = [];
  const hl = (x1: number, x2: number, y: number, on: boolean) =>
    out.push(
      `<div class="ln h${on ? ' on' : ''}" style="left:${x1}mm;top:${y}mm;width:${x2 - x1}mm"></div>`,
    );
  const vl = (x: number, y1: number, y2: number, on: boolean) =>
    out.push(
      `<div class="ln v${on ? ' on' : ''}" style="left:${x}mm;top:${y1}mm;height:${y2 - y1}mm"></div>`,
    );
  const rowY = (row: number) => HEAD + (row + 0.5) * ROW;

  first.forEach((m, i) => {
    const k = m.slot ?? i;
    const bye = m.resultType === 'bye';
    (['red', 'white'] as const).forEach((side, j) => {
      const row = 2 * k + j;
      out.push(`<div class="entrant${row % 2 ? '' : ' alt'}" style="top:${HEAD + row * ROW}mm;width:${L}mm;height:${ROW}mm">
        <span class="seat">${row + 1}</span><div class="who">${entrantHtml(m[side], bye)}</div></div>`);
    });
  });

  let prev: (number | undefined)[] = [];
  let advanced: boolean[] = [];
  let lastCenter: number | null = null;
  bracket.rounds.forEach((r, ri) => {
    const x0 = L + ri * W;
    const xm = x0 + W / 2;
    out.push(`<div class="round" style="left:${xm}mm;width:${W / 2}mm">${esc(r.label)}</div>`);
    const centers: (number | undefined)[] = [];
    const decided: boolean[] = [];
    r.matches.forEach((m, i) => {
      const k = m.slot ?? i;
      const yr = ri === 0 ? rowY(2 * k) : prev[2 * k];
      const yw = ri === 0 ? rowY(2 * k + 1) : prev[2 * k + 1];
      if (yr === undefined || yw === undefined) return;
      const yc = (yr + yw) / 2;
      const done = m.status === 'completed' && m.winnerSide !== null;
      const won = (side: Side) => done && m.winnerSide === side;
      // A line into a later round stays red all the way: whoever is on it went through the
      // match before. Only the vertical join shows who goes through this one.
      const into = (side: Side, j: number) =>
        ri === 0 ? won(side) : (advanced[2 * k + j] ?? false);
      hl(x0, xm, yr, into('red', 0));
      hl(x0, xm, yw, into('white', 1));
      vl(xm, yr, yc, won('red'));
      vl(xm, yc, yw, won('white'));
      hl(xm, x0 + W, yc, done);
      if (m.resultType !== 'bye') {
        const label = m.matchNumber !== null ? `#${m.matchNumber}` : '';
        out.push(`<div class="lbl" style="left:${xm + 1}mm;top:${yc - 3.4}mm">${label}</div>`);
      }
      centers[k] = yc;
      decided[k] = done;
      if (ri === rounds - 1 && k === 0) lastCenter = yc;
    });
    prev = centers;
    advanced = decided;
  });

  const final = bracket.rounds.at(-1)?.matches[0];
  if (final && lastCenter !== null) {
    const champ = final.status === 'completed' && final.winnerSide ? final[final.winnerSide] : null;
    out.push(`<div class="champ${champ ? ' on' : ''}" style="left:${L + rounds * W + 1.5}mm;top:${lastCenter - 6}mm;width:${WIN - 2}mm">
      <div class="k">${esc(winnerLabel)}</div>${champ ? entrantHtml(champ, false) : '<div class="nm muted">—</div>'}</div>`);
  }
  return `<section class="bracket" style="height:${HEAD + first.length * 2 * ROW + 2}mm">${out.join('')}</section>`;
}

/**
 * One side's point marks, growing outward from the middle: red is on the left, so its marks
 * read right to left with the first point next to the middle.
 */
function pointsHtml(score: ScoreSummary, side: Side, left = side === 'red'): string {
  const marks = scoreMarks(score, side).map(
    (x) => `<span class="pt${x.first ? ' first' : ''}">${esc(x.symbol)}</span>`,
  );
  return (left ? marks.reverse() : marks).join('');
}

/** A side's point marks with a ▲ per hansoku it committed on the outside. */
function sideMarksHtml(score: ScoreSummary, side: Side, left = side === 'red'): string {
  const fouls = '▲'.repeat(score.hansoku[side]);
  const marks = pointsHtml(score, side, left);
  if (left) return (fouls ? `<span class="hansoku">${fouls}</span> ` : '') + marks;
  return marks + (fouls ? ` <span class="hansoku">${fouls}</span>` : '');
}

/** Score marks as HTML: the match's first point circled, as on the scoreboard. */
export function scoreHtml(score: ScoreSummary | null): string {
  if (!score) return '';
  const side = (s: Side) => {
    const marks = scoreMarks(score, s);
    if (marks.length === 0 && score.hansoku[s] === 0) return '<span class="pt">·</span>';
    return sideMarksHtml(score, s);
  };
  return `${side('red')}<span class="sep">–</span>${side('white')}${
    score.encho ? ' <span class="encho">(encho)</span>' : ''
  }`;
}

const member = (p: { name: string; rank: string | null } | null) =>
  p
    ? `${esc(p.name)}${p.rank ? ` <span class="dojo">${esc(p.rank)}</span>` : ''}`
    : '<span class="muted">—</span>';

const shimpanName = (p: ShimpanPerson | null) => (p ? esc(p.name) : '<span class="muted">—</span>');

/** The two fukushin, one per line: names written "Last, First" already hold a comma. */
const fukushinLines = (s: Shimpan) =>
  s.fukushin.map((p) => `<div>${shimpanName(p)}</div>`).join('');

const was = (html: string) => `<s class="was">${html}</s>`;
/** The latest value, after the one it replaced struck through. */
const withWas = (now: string, before: string | null | undefined) =>
  before ? `${was(before)} ${now}` : now;

/** In a score cell: what was recorded on a small struck line above the latest value. */
const stacked = (now: string, before: string) => `<div class="was-line">${was(before)}</div>${now}`;

const fouls = (n: number) => '▲'.repeat(n);

/** How an individual match ended, for the middle column (points need no mark). */
function individualEnd(m: MatchHistoryDto): string {
  if (m.status !== 'completed' || !m.resultType) return '';
  if (m.resultType === 'points') return '';
  if (m.resultType === 'forfeit') return 'Fusensho / Kiken';
  if (m.resultType === 'encho') return 'E';
  if (m.resultType === 'decision') return 'Hantei';
  if (m.resultType === 'hikiwake') return '×';
  return esc(RESULT_LABELS[m.resultType]);
}

/** One filled-in row: player, ▲ and points per side, the position and end mark between. */
function filledRow(
  label: string,
  names: Record<Side, string>,
  score: ScoreSummary | null,
  before: { score: ScoreSummary; endMark: string | null } | null,
  end: string,
  winner: Side | null,
): string {
  const cells = (side: Side) => {
    const pts = score ? pointsHtml(score, side) : '';
    const f = score ? fouls(score.hansoku[side]) : '';
    const oldPts = before ? pointsHtml(before.score, side) : '';
    const oldF = before ? fouls(before.score.hansoku[side]) : '';
    return {
      pts: before && oldPts !== pts ? stacked(pts, oldPts || '·') : pts,
      fouls: before && oldF !== f ? stacked(f, oldF || '·') : f,
    };
  };
  const r = cells('red');
  const w = cells('white');
  const oldEnd = before?.endMark && before.endMark !== '✓' ? esc(before.endMark) : '';
  const mid = before && oldEnd !== end ? stacked(end, oldEnd || '·') : end;
  const won = (side: Side) => (winner === side ? ' won' : '');
  return `<tr>
    <td class="player red${won('red')}">${names.red}</td><td class="fouls red">${r.fouls}</td><td class="points red">${r.pts}</td>
    <td class="mid"><span class="pos">${esc(label)}</span><div class="end">${mid}</div></td>
    <td class="points">${w.pts}</td><td class="fouls">${w.fouls}</td><td class="player${won('white')}">${names.white}</td>
  </tr>`;
}

/** "Ana (Points)" or "Hikiwake", for the result line. */
function outcomeText(m: MatchHistoryDto, o: BoutResult): string {
  if (o.winner === null) return 'Hikiwake';
  return `${esc(m[o.winner]?.name ?? (o.winner === 'red' ? 'Red' : 'White'))} (${esc(RESULT_LABELS[o.resultType])})`;
}

/** A played match as a filled-in paper score sheet, with what changed after it started. */
function matchSheetHtml(m: ReportMatch): string {
  const c = m.changes ?? null;
  const replaced = (side: Side, i: number) => {
    const old = c?.replaced[side][i];
    return old ? esc(old) : null;
  };
  const stage = [m.pool, m.roundLabel].filter((s, i, all) => s && all.indexOf(s) === i).join(' · ');
  const winner = m.status === 'completed' ? m.winnerSide : null;
  const rows = m.team
    ? m.team.bouts
        .map((b, i) =>
          filledRow(
            b.label,
            {
              red: withWas(member(b.red), b.label === 'Daihyosen' ? null : replaced('red', i)),
              white: withWas(
                member(b.white),
                b.label === 'Daihyosen' ? null : replaced('white', i),
              ),
            },
            b.score,
            c?.bouts[i] ?? null,
            b.endMark && b.endMark !== '✓' ? esc(b.endMark) : '',
            b.finished ? b.winner : null,
          ),
        )
        .join('')
    : filledRow(
        'Shiai',
        {
          red: withWas(name(m.red, 'TBD'), replaced('red', 0)),
          white: withWas(name(m.white, 'TBD'), replaced('white', 0)),
        },
        m.score,
        c?.bouts[0] ?? null,
        individualEnd(m),
        winner,
      );
  const result =
    m.status !== 'completed'
      ? '<span class="muted">Not finished</span>'
      : m.resultType === 'hikiwake' || !m.winnerSide
        ? 'Hikiwake'
        : outcomeText(m, {
            winner: m.winnerSide,
            resultType: m.resultType ?? 'points',
            reason: null,
          });
  const shimpan = (now: ShimpanPerson | null | undefined, old: string | null | undefined) =>
    withWas(now ? esc(now.name) : '<span class="muted">—</span>', old ? esc(old) : null);
  const notes = c?.notes.length
    ? `<div class="changes"><span class="k">Changed after the match started</span>
        <ul>${c.notes
          .map(
            (n) =>
              `<li><b>${n.by === 'admin' ? 'Admin' : 'Operator'}</b>: ${esc(n.what)}${
                n.reasons.length ? ` — ${n.reasons.map(esc).join('; ')}` : ''
              }</li>`,
          )
          .join('')}</ul></div>`
    : '';
  return `<article class="sheet">
    <div class="sheet-head">
      <span class="no">${m.matchNumber !== null ? `#${m.matchNumber}` : ''}</span>
      <span class="stage">${esc(stage)}${m.status === 'in_progress' ? ' <span class="live">On court now</span>' : ''}</span>
      <span class="court">${m.courtNumber !== null ? `Court <b>${courtLetter(m.courtNumber)}</b>` : ''}</span>
    </div>
    <table class="grid${m.team ? '' : ' single'}">
      <colgroup><col class="c-player"><col class="c-fouls"><col class="c-points"><col class="c-mid"><col class="c-points"><col class="c-fouls"><col class="c-player"></colgroup>
      <thead>
        <tr class="sides">
          <th colspan="3" class="aka">${m.team ? name(m.red, 'TBD') : 'Aka · Red'}</th>
          <th></th>
          <th colspan="3" class="shiro">${m.team ? name(m.white, 'TBD') : 'Shiro · White'}</th>
        </tr>
        <tr class="cols"><th>Player</th><th>▲</th><th>Points</th><th>E · Hantei · ×</th><th>Points</th><th>▲</th><th>Player</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="result">
      <span><span class="k">Winner</span> ${withWas(result, c?.outcome ? outcomeText(m, c.outcome) : null)}</span>
      ${m.team ? `<span><span class="k">Wins</span> ${m.team.tally.red.wins}–${m.team.tally.white.wins} <span class="k">Ippon</span> ${m.team.tally.red.ippon}–${m.team.tally.white.ippon}</span>` : ''}
    </div>
    <div class="result">
      <span><span class="k">Shushin</span> ${shimpan(m.shimpan?.shushin, c?.shimpan.shushin)}</span>
      <span><span class="k">Fukushin</span> ${shimpan(m.shimpan?.fukushin[0], c?.shimpan.fukushin[0])}; ${shimpan(m.shimpan?.fukushin[1], c?.shimpan.fukushin[1])}</span>
      <span><span class="k">Recorded by</span> ${m.recordedBy ? esc(m.recordedBy) : '<span class="write"></span>'}</span>
    </div>
    ${notes}
  </article>`;
}

/** Every match that was played, as score sheets in match number order. */
function matchSheets(matches: ReportMatch[], final: boolean): string {
  const last = Number.MAX_SAFE_INTEGER;
  const played = matches
    .filter((m) => m.started && (m.status === 'completed' || m.status === 'in_progress'))
    .sort((a, b) => (a.matchNumber ?? last) - (b.matchNumber ?? last));
  if (played.length === 0) return '';
  return `<section class="sheets">
    <h2>Score sheets</h2>
    <p class="legend">Points: M men · K kote · D do · T tsuki · H from hansoku — the first point is circled. ▲ one per hansoku. Between the points: E encho · Hantei · × hikiwake.${final ? '' : ' <s class="was">Struck through</s>: what was recorded before a later change.'}</p>
    ${played.map(matchSheetHtml).join('')}
  </section>`;
}

/**
 * One side's score in the results table, where white is on the left and red on the right
 * of the winner: points grow outward from the winner column, ▲ on the outside. A team
 * match shows that team's bout wins and ippon instead.
 */
function sideScoreHtml(m: MatchHistoryDto, side: Side): string {
  if (m.team) return esc(formatTeamSide(m.team, side));
  if (!m.score) return '';
  const marks = sideMarksHtml(m.score, side, side === 'white');
  return marks || '<span class="pt">·</span>';
}

function resultsTable(matches: ReportMatch[]): string {
  if (matches.length === 0) return '<p class="muted">No matches yet.</p>';
  // Only when someone noted who refereed; otherwise the column would be empty.
  const withShimpan = matches.some((m) => m.shimpan);
  const rows = matches
    .map((m) => {
      const w = m.status === 'completed' && m.winnerSide ? m[m.winnerSide] : null;
      const status =
        m.status === 'completed' && m.resultType
          ? esc(RESULT_LABELS[m.resultType])
          : m.status === 'in_progress'
            ? 'In progress'
            : 'Not played';
      return `<tr>
        <td class="num">${m.matchNumber ?? ''}</td>
        <td>${esc(m.roundLabel ?? '')}</td>
        <td class="side white">${name(m.white, 'TBD', '<span class="dot white"></span>')}</td>
        <td class="score white">${sideScoreHtml(m, 'white')}</td>
        <td class="win">${w ? esc(w.name) : ''}</td>
        <td class="score">${sideScoreHtml(m, 'red')}</td>
        <td class="side red">${name(m.red, 'TBD', '', '<span class="dot red after"></span>')}</td>
        <td>${status}${m.changes?.notes.length ? ' <span class="changed">· changed</span>' : ''}</td>
        ${
          withShimpan
            ? m.shimpan
              ? `<td class="shimpan">${shimpanName(m.shimpan.shushin)}</td><td class="shimpan">${fukushinLines(m.shimpan)}</td>`
              : '<td></td><td></td>'
            : ''
        }
      </tr>`;
    })
    .join('');
  return `<table class="results">
    <thead><tr><th>No.</th><th>Round</th><th>White</th><th class="score white">Score</th><th class="win">Winner</th><th>Score</th><th class="side red">Red</th><th>Result</th>${withShimpan ? '<th>Shushin</th><th>Fukushin</th>' : ''}</tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function standingsHtml(s: Standings): string {
  const item = (place: string, c: CompetitorInfo | null) =>
    c
      ? `<div class="place"><span class="medal">${place}</span><div>${name(c, '')}</div></div>`
      : '';
  return `<section class="standings">
    ${item('1st', s.first)}${item('2nd', s.second)}${s.third.map((c) => item('3rd', c)).join('')}
  </section>`;
}

/** Self-contained printable HTML for one division: standings, bracket, and all results. */
export function renderDivisionReport(r: DivisionReport): string {
  const matches = r.final ? r.matches.map((m) => ({ ...m, changes: null })) : r.matches;
  const draw: Draw | null = r.bracket ?? handMadeDraw(matches);
  const size = pageSize(draw);
  const standings = draw ? bracketStandings(draw, matches) : null;
  // A fight for 3rd place is drawn on its own below, its round as wide as the bracket's.
  const roundWidth = draw ? (size.width - 20 - L - WIN) / draw.rounds.length : 0;
  const thirdPlace = (draw?.thirdPlace ?? [])
    .map((m) =>
      bracketHtml(
        { rounds: [{ label: m.label ?? 'Fight for 3rd place', matches: [{ ...m, slot: 0 }] }] },
        L + WIN + roundWidth,
        '3rd place',
      ),
    )
    .join('');
  const generated = r.generatedAt.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.tournamentName)} – ${esc(r.divisionName)}${r.final ? ' – Final results' : ''}</title>
<style>
  @page { size: ${size.width}mm ${size.height}mm; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 10pt/1.3 "Segoe UI", system-ui, Roboto, "Noto Sans", "Noto Sans JP", sans-serif; color: #111; background: #fff; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 3mm; margin-bottom: 4mm; }
  h1 { font-size: 20pt; margin: 0; }
  .tournament { font-size: 10pt; text-transform: uppercase; letter-spacing: .08em; color: #555; }
  .meta-line { color: #555; font-size: 9pt; text-align: right; }
  .muted { color: #888; }
  .dojo { color: #666; font-size: .85em; }
  .standings { display: flex; flex-wrap: wrap; gap: 3mm 8mm; margin-bottom: 5mm; }
  .place { font-size: 11pt; display: flex; align-items: baseline; }
  .club { color: #666; font-size: .8em; font-weight: 400; line-height: 1.15; }
  .medal { display: inline-block; min-width: 9mm; font-weight: 700; }
  .bracket { position: relative; margin-bottom: 4mm; }
  .bracket .round { position: absolute; top: 0; white-space: nowrap; font-weight: 700; font-size: 8pt; text-transform: uppercase; letter-spacing: .05em; color: #444; padding-left: 1mm; }
  .entrant { position: absolute; left: 0; display: flex; align-items: center; border-bottom: .2mm solid #e2e2e2; overflow: hidden; }
  .entrant.alt { background: #f6f6f6; }
  .entrant .seat { width: 7mm; flex: none; text-align: center; font-size: 7.5pt; color: #777; font-variant-numeric: tabular-nums; }
  .entrant .who { min-width: 0; padding-right: 1.5mm; border-left: .2mm solid #ccc; padding-left: 2mm; }
  .entrant .nm, .champ .nm { font-size: 8.5pt; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .entrant .club, .champ .club { font-size: 6.5pt; line-height: 1.1; color: #777; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ln { position: absolute; border: 0 solid #9a9a9a; }
  .ln.h { height: 0; border-top-width: .35mm; }
  .ln.v { width: 0; border-left-width: .35mm; }
  .ln.on { border-color: #c8102e; z-index: 1; }
  .lbl { position: absolute; font-size: 6.5pt; color: #555; white-space: nowrap; line-height: 1.2; }
  .champ { position: absolute; border: .35mm solid #999; border-radius: 1mm; padding: .8mm 2mm; background: #fff; }
  .champ.on { border-color: #c8102e; }
  .champ .k { font-size: 6.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #c8102e; }
  .results-page { break-before: page; }
  h2 { font-size: 13pt; margin: 0 0 3mm; }
  table.results { width: 100%; border-collapse: collapse; font-size: 9pt; }
  .results th { text-align: left; border-bottom: .4mm solid #111; padding: 1mm 1.5mm; }
  .results td { border-bottom: .2mm solid #ddd; padding: 1mm 1.5mm; vertical-align: top; }
  .results tr { break-inside: avoid; }
  .num { font-variant-numeric: tabular-nums; }
  .win { font-weight: 700; }
  .score { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .results .score.white, .results .side.red { text-align: right; }
  .results .win { text-align: center; }
  .dot.after { margin: 0 0 0 1.5mm; }
  .pt { display: inline-flex; align-items: center; justify-content: center; width: 1.5em; height: 1.5em; border: .25mm solid transparent; border-radius: 50%; }
  .pt.first { border-color: currentColor; }
  .sep { margin: 0 .2em; }
  .encho { font-size: .85em; color: #666; }
  .dot { display: inline-block; width: 2.2mm; height: 2.2mm; border-radius: 50%; margin-right: 1.5mm; vertical-align: middle; border: .2mm solid #999; }
  .dot.red { background: #c8102e; border-color: #c8102e; }
  .dot.white { background: #fff; }
  .hansoku { font-size: .75em; color: #888; }
  .shimpan { font-size: 8pt; color: #444; }
  p.shimpan { margin: 1mm 0 0; }
  .shimpan .role { color: #777; }
${SHEET_CSS}
  .sheets { break-before: page; margin-top: 8mm; }
  .was-line { font-size: 8pt; line-height: 1.1; }
  .was-line .pt { width: 1.3em; height: 1.3em; }
  .legend { font-size: 8pt; color: #444; margin: 0 0 3mm; }
  .sheets .sheet { padding: 1.5mm 3mm 2mm; margin-bottom: 3mm; }
  .sheets .sheet-head { margin-bottom: 1mm; }
  .sheets .sheet-head .no, .sheets .sheet-head .court b { font-size: 13pt; }
  .sheets .grid th, .sheets .grid td { padding: .4mm 1.5mm; }
  .sheets .grid .sides th { font-size: 10pt; padding: .6mm 2mm; }
  .sheets .grid tbody td { height: 7.5mm; }
  .sheets .grid.single tbody td { height: 11mm; }
  .sheets .grid .player { font-size: 10pt; }
  .sheets .result { margin-top: 1mm; }
  .grid .points { text-align: left; white-space: nowrap; }
  .grid .points.red { text-align: right; }
  .grid .fouls { text-align: center; color: #555; }
  .grid .player.won { font-weight: 700; }
  .grid .mid .end { font-size: 9pt; font-weight: 600; }
  .was, .was .pt { color: #888; text-decoration: line-through; }
  .changed { color: #b45309; font-size: 8pt; }
  .changes { margin-top: 1mm; font-size: 8.5pt; border-top: .2mm dashed #999; padding-top: 1mm; }
  .changes .k { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: #555; }
  .changes ul { margin: .5mm 0 0; padding-left: 5mm; }
  @media screen { body { padding: 10mm; max-width: ${size.width}mm; margin: 0 auto; } }
</style></head>
<body>
  <header>
    <div><div class="tournament">${esc(r.tournamentName)}</div><h1>${esc(r.divisionName)}</h1></div>
    <div class="meta-line">${r.final ? 'Final results<br>' : ''}${r.shimpanCho ? `Shimpan-cho: ${esc(r.shimpanCho.name)}<br>` : ''}${esc(rulesLine(r.rules))}<br>Generated ${esc(generated)}</div>
  </header>
  ${standings ? standingsHtml(standings) : ''}
  ${draw ? bracketHtml(draw, size.width - 20) + thirdPlace : ''}
  <section class="${draw ? 'results-page' : ''}">
    <h2>Results</h2>
    ${resultsTable(matches)}
  </section>
  ${matchSheets(matches, r.final ?? false)}
</body></html>`;
}
