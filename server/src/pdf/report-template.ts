import {
  RESULT_LABELS,
  formatClock,
  formatTeamTally,
  scoreMarks,
  type BracketDto,
  type CompetitorInfo,
  type MatchHistoryDto,
  type RulesConfig,
  type ScoreSummary,
  type Shimpan,
  type ShimpanPerson,
  type Side,
  type TeamMatchSummary,
} from '@kendo/shared';

export interface DivisionReport {
  tournamentName: string;
  /** The tournament's head referee, if noted. */
  shimpanCho?: ShimpanPerson | null;
  divisionName: string;
  rules: RulesConfig;
  bracket: BracketDto | null;
  /** Every real match in the division (bracket and stand-alone), no byes. */
  matches: MatchHistoryDto[];
  generatedAt: Date;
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

/** Medal positions from a finished (or partly finished) bracket. */
export function bracketStandings(
  bracket: BracketDto,
  matches: MatchHistoryDto[],
): Standings | null {
  const byId = new Map(matches.map((m) => [m.id, m]));
  const finalRound = bracket.rounds.at(-1);
  const final = finalRound?.matches[0] ? byId.get(finalRound.matches[0].id) : undefined;
  if (!final || final.status !== 'completed') return null;
  const semis = bracket.rounds.length >= 2 ? (bracket.rounds.at(-2)?.matches ?? []) : [];
  return {
    first: winner(final),
    second: loser(final),
    third: semis
      .map((s) => byId.get(s.id))
      .filter((s): s is MatchHistoryDto => s !== undefined)
      .map(loser)
      .filter((c): c is CompetitorInfo => c !== null),
  };
}

export const esc = (s: string | null | undefined) =>
  (s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

/** Page size in mm that fits the bracket: A4/A3 landscape, A3 portrait, or taller. */
export function pageSize(bracket: BracketDto | null): { width: number; height: number } {
  const rows = bracket?.rounds[0]?.matches.length ?? 0;
  const needed = 50 + rows * 13;
  if (needed <= 190) return { width: 297, height: 210 };
  if (needed <= 277) return { width: 420, height: 297 };
  if (needed <= 400) return { width: 297, height: 420 };
  return { width: 297, height: Math.ceil(needed + 20) };
}

export function rulesLine(r: RulesConfig): string {
  const encho = !r.enchoEnabled
    ? 'no encho'
    : r.enchoTimeMs === null
      ? 'encho: sudden death'
      : `encho ${formatClock(r.enchoTimeMs)}`;
  return `${formatClock(r.matchTimeMs)} · first to ${r.pointsToWin} · ${encho}`;
}

function name(c: CompetitorInfo | null, fallback: string): string {
  if (!c) return `<span class="muted">${esc(fallback)}</span>`;
  return `${esc(c.name)}${c.dojo ? ` <span class="dojo">${esc(c.dojo)}</span>` : ''}`;
}

function bracketHtml(bracket: BracketDto, byId: Map<number, MatchHistoryDto>): string {
  const rows = bracket.rounds[0]?.matches.length ?? 1;
  const headers = bracket.rounds
    .map(
      (r, col) =>
        `<div class="round" style="grid-column:${col + 1};grid-row:1">${esc(r.label)}</div>`,
    )
    .join('');
  const cells = bracket.rounds
    .flatMap((r, col) => {
      const span = 2 ** col;
      return r.matches.map((m) => {
        const full = byId.get(m.id);
        const bye = m.resultType === 'bye';
        const line = (side: 'red' | 'white') => {
          const won = m.status === 'completed' && m.winnerSide === side && !bye;
          return `<div class="line ${side}${won ? ' won' : ''}">${name(m[side], bye ? 'bye' : 'TBD')}</div>`;
        };
        // Already-escaped HTML pieces: the match number and the score marks.
        const meta = bye
          ? 'bye'
          : [m.matchNumber !== null ? `#${m.matchNumber}` : '', full ? matchScoreHtml(full) : '']
              .filter(Boolean)
              .join(' · ');
        return `<div class="cell" style="grid-column:${col + 1};grid-row:${2 + (m.slot ?? 0) * span} / span ${span}">
          <div class="match${bye ? ' bye' : ''}"><div class="meta">${meta}</div>${line('red')}${line('white')}</div>
        </div>`;
      });
    })
    .join('');
  return `<section class="bracket" style="grid-template-columns:repeat(${bracket.rounds.length},1fr);grid-template-rows:auto repeat(${rows},1fr)">${headers}${cells}</section>`;
}

/**
 * One side's point marks and a ▲ per hansoku that side committed, growing outward from the
 * middle: red is on the left here, so its marks read right to left with the first point
 * next to the middle, and its ▲ go on the outside.
 */
function sideMarksHtml(score: ScoreSummary, side: Side): string {
  const marks = scoreMarks(score, side).map(
    (x) => `<span class="pt${x.first ? ' first' : ''}">${esc(x.symbol)}</span>`,
  );
  const fouls = '▲'.repeat(score.hansoku[side]);
  if (side === 'red') {
    return (fouls ? `<span class="hansoku">${fouls}</span> ` : '') + marks.reverse().join('');
  }
  return marks.join('') + (fouls ? ` <span class="hansoku">${fouls}</span>` : '');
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

/** Team tally as text: "3–1 wins · 5–2 ippon". */
function tallyHtml(t: TeamMatchSummary): string {
  return esc(formatTeamTally(t));
}

/** A match's score: the point marks, or for a team match its bout wins and ippon. */
function matchScoreHtml(m: MatchHistoryDto): string {
  return m.team ? tallyHtml(m.team) : scoreHtml(m.score);
}

const member = (p: { name: string; rank: string | null } | null) =>
  p
    ? `${esc(p.name)}${p.rank ? ` <span class="dojo">${esc(p.rank)}</span>` : ''}`
    : '<span class="muted">—</span>';

/** One team match bout by bout: who fought each position and the points they took. */
function teamMatchHtml(m: MatchHistoryDto, team: TeamMatchSummary): string {
  const w = m.status === 'completed' && m.winnerSide ? m[m.winnerSide] : null;
  const rows = team.bouts
    .map((b) => {
      const won = (side: Side) => (b.finished && b.winner === side ? ' won' : '');
      const marks = (side: Side) => sideMarksHtml(b.score, side);
      return `<tr>
        <td class="pos">${esc(b.label)}</td>
        <td class="player red${won('red')}">${member(b.red)}</td>
        <td class="marks red">${marks('red')}</td>
        <td class="end">${b.endMark ? esc(b.endMark) : b.finished ? '' : '<span class="muted">–</span>'}</td>
        <td class="marks">${marks('white')}</td>
        <td class="player${won('white')}">${member(b.white)}</td>
      </tr>`;
    })
    .join('');
  return `<article class="team-match">
    <h3>${m.matchNumber !== null ? `#${m.matchNumber} · ` : ''}${esc(m.roundLabel ?? '')}
      <span class="tally">${tallyHtml(team)}${w ? ` · <strong>${esc(w.name)}</strong> wins` : ''}</span></h3>
    <table class="bouts">
      <thead><tr><th></th>
        <th class="player red"><span class="dot red"></span>${name(m.red, 'TBD')}</th><th></th><th></th><th></th>
        <th class="player"><span class="dot white"></span>${name(m.white, 'TBD')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${m.shimpan ? `<p class="shimpan">${shimpanLine(m.shimpan)}</p>` : ''}
  </article>`;
}

const shimpanName = (p: ShimpanPerson | null) => (p ? esc(p.name) : '<span class="muted">—</span>');

/** The two fukushin, "Cruz, Reyes" (— where nobody is noted). */
const fukushinText = (s: Shimpan) => `${shimpanName(s.fukushin[0])}, ${shimpanName(s.fukushin[1])}`;

/** "Shushin Tanaka · Fukushin Cruz, Reyes", with each role named, as on the court display. */
const shimpanLine = (s: Shimpan) =>
  `<span class="role">Shushin</span> ${shimpanName(s.shushin)} · <span class="role">Fukushin</span> ${fukushinText(s)}`;

function teamDetails(matches: MatchHistoryDto[]): string {
  const played = matches.filter((m) => m.team);
  if (played.length === 0) return '';
  return `<section class="team-details">
    <h2>Bout by bout</h2>
    ${played.map((m) => (m.team ? teamMatchHtml(m, m.team) : '')).join('')}
  </section>`;
}

function resultsTable(matches: MatchHistoryDto[]): string {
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
        <td><span class="dot red"></span>${name(m.red, 'TBD')}</td>
        <td><span class="dot white"></span>${name(m.white, 'TBD')}</td>
        <td class="win">${w ? esc(w.name) : ''}</td>
        <td>${status}</td>
        <td class="score">${matchScoreHtml(m)}</td>
        ${
          withShimpan
            ? m.shimpan
              ? `<td class="shimpan">${shimpanName(m.shimpan.shushin)}</td><td class="shimpan">${fukushinText(m.shimpan)}</td>`
              : '<td></td><td></td>'
            : ''
        }
      </tr>`;
    })
    .join('');
  return `<table class="results">
    <thead><tr><th>No.</th><th>Round</th><th>Red</th><th>White</th><th>Winner</th><th>Result</th><th>Score (red – white)</th>${withShimpan ? '<th>Shushin</th><th>Fukushin</th>' : ''}</tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function standingsHtml(s: Standings): string {
  const item = (place: string, c: CompetitorInfo | null) =>
    c ? `<div class="place"><span class="medal">${place}</span>${name(c, '')}</div>` : '';
  return `<section class="standings">
    ${item('1st', s.first)}${item('2nd', s.second)}${s.third.map((c) => item('3rd', c)).join('')}
  </section>`;
}

/** Self-contained printable HTML for one division: standings, bracket, and all results. */
export function renderDivisionReport(r: DivisionReport): string {
  const size = pageSize(r.bracket);
  const byId = new Map(r.matches.map((m) => [m.id, m]));
  const standings = r.bracket ? bracketStandings(r.bracket, r.matches) : null;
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
<title>${esc(r.tournamentName)} – ${esc(r.divisionName)}</title>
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
  .place { font-size: 11pt; }
  .medal { display: inline-block; min-width: 9mm; font-weight: 700; }
  .bracket { display: grid; column-gap: 6mm; min-height: ${Math.max(60, size.height - 70)}mm; }
  .round { font-weight: 700; font-size: 9pt; text-transform: uppercase; letter-spacing: .05em; color: #444; padding-bottom: 2mm; }
  .cell { display: flex; align-items: center; padding: .6mm 0; }
  .match { width: 100%; border: .3mm solid #999; border-radius: 1.5mm; overflow: hidden; break-inside: avoid; }
  .match.bye { border-style: dashed; color: #888; }
  .match .meta { font-size: 7.5pt; color: #666; padding: .4mm 1.5mm; border-bottom: .2mm solid #ddd; min-height: 4mm; }
  .line { padding: .6mm 1.5mm .6mm 2.5mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-left: 1.2mm solid transparent; }
  .line.red { border-left-color: #c8102e; }
  .line.white { border-left-color: #bbb; }
  .line.won { font-weight: 700; }
  .results-page { break-before: page; }
  h2 { font-size: 13pt; margin: 0 0 3mm; }
  table.results { width: 100%; border-collapse: collapse; font-size: 9pt; }
  .results th { text-align: left; border-bottom: .4mm solid #111; padding: 1mm 1.5mm; }
  .results td { border-bottom: .2mm solid #ddd; padding: 1mm 1.5mm; vertical-align: top; }
  .results tr { break-inside: avoid; }
  .num { font-variant-numeric: tabular-nums; }
  .win { font-weight: 700; }
  .score { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .pt { display: inline-flex; align-items: center; justify-content: center; width: 1.5em; height: 1.5em; border: .25mm solid transparent; border-radius: 50%; }
  .pt.first { border-color: currentColor; }
  .sep { margin: 0 .2em; }
  .encho { font-size: .85em; color: #666; }
  .dot { display: inline-block; width: 2.2mm; height: 2.2mm; border-radius: 50%; margin-right: 1.5mm; vertical-align: middle; border: .2mm solid #999; }
  .dot.red { background: #c8102e; border-color: #c8102e; }
  .dot.white { background: #fff; }
  .team-details { margin-top: 6mm; }
  .team-match { break-inside: avoid; margin-bottom: 5mm; }
  .team-match h3 { font-size: 10.5pt; margin: 0 0 1.5mm; display: flex; justify-content: space-between; gap: 4mm; }
  .team-match .tally { font-weight: 400; color: #444; }
  table.bouts { width: 100%; border-collapse: collapse; font-size: 9pt; table-layout: fixed; }
  .bouts th { border-bottom: .4mm solid #111; padding: 1mm 1.5mm; font-weight: 700; }
  .bouts td { border-bottom: .2mm solid #ddd; padding: .8mm 1.5mm; vertical-align: middle; }
  .bouts tr { break-inside: avoid; }
  .bouts .pos { width: 20mm; font-size: 8pt; text-transform: uppercase; letter-spacing: .04em; color: #555; }
  .bouts .player { text-align: left; }
  .bouts .player.red { text-align: right; }
  .bouts .player.won { font-weight: 700; }
  .bouts .marks { width: 22mm; white-space: nowrap; }
  .bouts .marks.red { text-align: right; }
  .bouts .end { width: 16mm; text-align: center; font-size: 8pt; color: #444; }
  .hansoku { font-size: .75em; color: #888; }
  .shimpan { font-size: 8pt; color: #444; }
  p.shimpan { margin: 1mm 0 0; }
  .shimpan .role { color: #777; }
  @media screen { body { padding: 10mm; max-width: ${size.width}mm; margin: 0 auto; } }
</style></head>
<body>
  <header>
    <div><div class="tournament">${esc(r.tournamentName)}</div><h1>${esc(r.divisionName)}</h1></div>
    <div class="meta-line">${r.shimpanCho ? `Shimpan-cho: ${esc(r.shimpanCho.name)}<br>` : ''}${esc(rulesLine(r.rules))}<br>Generated ${esc(generated)}</div>
  </header>
  ${standings ? standingsHtml(standings) : ''}
  ${r.bracket ? bracketHtml(r.bracket, byId) : ''}
  <section class="${r.bracket ? 'results-page' : ''}">
    <h2>Results</h2>
    ${resultsTable(r.matches)}
  </section>
  ${teamDetails(r.matches)}
</body></html>`;
}
