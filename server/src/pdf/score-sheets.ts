import {
  courtLetter,
  positionLabel,
  teamPositions,
  type CompetitorInfo,
  type LineupMember,
  type MatchFormat,
  type MatchHistoryDto,
  type RulesConfig,
  type ShimpanPerson,
  type Side,
  type TeamSize,
} from '@kendo/shared';
import { esc, rulesLine } from './report-template.js';

export interface ScoreSheetsData {
  tournamentName: string;
  divisionName: string;
  rules: RulesConfig;
  /** Positions per team, for team matches whose lineup is not set yet. */
  teamSize: TeamSize;
  format: MatchFormat;
  /** Empty sheets to fill in by hand, for matches the app does not know about. */
  blank?: boolean;
  /** Every match in the division; the sheets cover the ones not finished yet. */
  matches: MatchHistoryDto[];
  generatedAt: Date;
}

/**
 * Not finished yet, so it needs a paper sheet: grouped by court, then by match number so a
 * volunteer can find a match in the pile. (Queue order would put the match on court last.)
 */
export function unplayedMatches(matches: MatchHistoryDto[]): MatchHistoryDto[] {
  const last = Number.MAX_SAFE_INTEGER;
  return matches
    .filter((m) => m.status !== 'completed')
    .sort(
      (a, b) =>
        (a.courtNumber ?? last) - (b.courtNumber ?? last) ||
        (a.matchNumber ?? last) - (b.matchNumber ?? last),
    );
}

const write = '<span class="write"></span>';

/** Who fills a side: the name, or where they come from with a line to write the name. */
function sideName(m: SheetMatch, side: Side): string {
  const c: CompetitorInfo | null = m[side];
  if (c) return `${esc(c.name)}${c.dojo ? ` <span class="dojo">${esc(c.dojo)}</span>` : ''}`;
  const f = m.from[side];
  if (!f) return write;
  return `<span class="muted">${f.loser ? 'Loser' : 'Winner'} of #${f.matchNumber ?? f.id}</span> ${write}`;
}

const member = (p: LineupMember | null | undefined) =>
  p ? `${esc(p.name)}${p.rank ? ` <span class="dojo">${esc(p.rank)}</span>` : ''}` : write;

const shimpanName = (p: ShimpanPerson | null | undefined) => (p ? esc(p.name) : write);

/** One row of the sheet: player, fouls and points per side, the position and end mark between. */
function row(label: string, red: string, white: string): string {
  return `<tr>
    <td class="player red">${red}</td><td class="fouls"></td><td class="points"></td>
    <td class="mid"><span class="pos">${esc(label)}</span></td>
    <td class="points"></td><td class="fouls"></td><td class="player">${white}</td>
  </tr>`;
}

const box = (label: string) => `<span class="check">${esc(label)}</span>`;

/** What a sheet shows of a match; a blank sheet has none of it. */
type SheetMatch = Pick<
  MatchHistoryDto,
  | 'format'
  | 'matchNumber'
  | 'pool'
  | 'roundLabel'
  | 'courtNumber'
  | 'status'
  | 'red'
  | 'white'
  | 'from'
  | 'lineup'
  | 'shimpan'
>;

const blankMatch = (format: MatchFormat): SheetMatch => ({
  format,
  matchNumber: null,
  pool: null,
  roundLabel: null,
  courtNumber: null,
  status: 'scheduled',
  red: null,
  white: null,
  from: { red: null, white: null },
  lineup: null,
  shimpan: null,
});

function sheetHtml(m: SheetMatch, size: TeamSize, newPage: boolean, blank: boolean): string {
  const team = m.format === 'team';
  const stage = [m.pool, m.roundLabel].filter((s, i, all) => s && all.indexOf(s) === i).join(' · ');
  const court =
    m.courtNumber !== null ? `Court <b>${courtLetter(m.courtNumber)}</b>` : `Court ${write}`;
  const positions = m.lineup?.red.length || size;
  const labels =
    positions === 3 || positions === 5 ? teamPositions(positions).map(positionLabel) : [];
  const rows = team
    ? Array.from({ length: positions }, (_, i) =>
        row(labels[i] ?? `Bout ${i + 1}`, member(m.lineup?.red[i]), member(m.lineup?.white[i])),
      ).join('') + row('Daihyosen', write, write)
    : row('Shiai', sideName(m, 'red'), sideName(m, 'white'));
  // Only pool team matches may be drawn; a blank sheet may be for one.
  const winner = `${box('Red')}${box('White')}${team && (m.pool || blank) ? box('Hikiwake') : ''}`;
  const ended = team
    ? `Wins <span class="num-box"></span>–<span class="num-box"></span> · Ippon <span class="num-box"></span>–<span class="num-box"></span>`
    : ['Points', 'Lead at time', 'Encho', 'Hantei', 'Fusensho / Kiken'].map(box).join('');
  return `<article class="sheet${newPage ? ' new-page' : ''}">
    <div class="sheet-head">
      <span class="no">${m.matchNumber !== null ? `#${m.matchNumber}` : `No. ${write}`}</span>
      <span class="stage">${stage ? esc(stage) : `<span class="muted">Stage</span> ${write}`}${m.status === 'in_progress' ? ' <span class="live">On court now</span>' : ''}</span>
      <span class="court">${court}</span>
    </div>
    <table class="grid${team ? '' : ' single'}">
      <colgroup><col class="c-player"><col class="c-fouls"><col class="c-points"><col class="c-mid"><col class="c-points"><col class="c-fouls"><col class="c-player"></colgroup>
      <thead>
        <tr class="sides">
          <th colspan="3" class="aka">${team ? sideName(m, 'red') : 'Aka · Red'}</th>
          <th></th>
          <th colspan="3" class="shiro">${team ? sideName(m, 'white') : 'Shiro · White'}</th>
        </tr>
        <tr class="cols"><th>Player</th><th>▲</th><th>Points</th><th>E · Hantei · ×</th><th>Points</th><th>▲</th><th>Player</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="result">
      <span><span class="k">Winner</span> ${winner}</span>
      <span>${team ? '' : '<span class="k">Ended by</span> '}${ended}</span>
    </div>
    <div class="result">
      <span><span class="k">Shushin</span> ${shimpanName(m.shimpan?.shushin)}</span>
      <span><span class="k">Fukushin</span> ${shimpanName(m.shimpan?.fukushin[0])} ${shimpanName(m.shimpan?.fukushin[1])}</span>
      <span><span class="k">Recorded by</span> ${write}</span>
    </div>
  </article>`;
}

/** Printable paper score sheets, one per match not finished yet, as backup for the courts. */
export function renderScoreSheets(d: ScoreSheetsData): string {
  // One page of blank sheets, to print as many copies as needed.
  const list: SheetMatch[] = d.blank
    ? Array.from({ length: d.format === 'team' ? 1 : 2 }, () => blankMatch(d.format))
    : unplayedMatches(d.matches);
  const generated = d.generatedAt.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const sheets = list
    // Team sheets get a page each; individual ones share pages until the court changes.
    .map((m, i) =>
      sheetHtml(
        m,
        d.teamSize,
        i > 0 && (m.format === 'team' || m.courtNumber !== list[i - 1]?.courtNumber),
        d.blank ?? false,
      ),
    )
    .join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.tournamentName)} – ${esc(d.divisionName)} – score sheets</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 10pt/1.3 "Segoe UI", system-ui, Roboto, "Noto Sans", "Noto Sans JP", sans-serif; color: #111; background: #fff; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 2mm; margin-bottom: 2mm; }
  h1 { font-size: 16pt; margin: 0; }
  .tournament { font-size: 9pt; text-transform: uppercase; letter-spacing: .08em; color: #555; }
  .meta-line { color: #555; font-size: 8.5pt; text-align: right; }
  .legend { font-size: 8pt; color: #444; margin: 0 0 4mm; }
  .muted { color: #777; }
  .dojo { color: #666; font-size: .85em; }
  .write { display: inline-block; min-width: 30mm; border-bottom: .3mm solid #555; height: 1.1em; vertical-align: bottom; }
  .sheet { break-inside: avoid; border: .4mm solid #111; border-radius: 1.5mm; padding: 2mm 3mm 2.5mm; margin-bottom: 5mm; }
  .sheet.new-page { break-before: page; }
  .sheet-head { display: flex; align-items: baseline; gap: 4mm; margin-bottom: 1.5mm; }
  .sheet-head .no { font-size: 16pt; font-weight: 800; }
  .sheet-head .stage { flex: 1; font-size: 11pt; font-weight: 600; }
  .sheet-head .court { font-size: 12pt; }
  .sheet-head .court b { font-size: 16pt; }
  .live { font-size: 8pt; font-weight: 700; border: .3mm solid #111; border-radius: 1mm; padding: 0 1.5mm; margin-left: 2mm; vertical-align: middle; }
  table.grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .c-fouls { width: 14mm; } .c-points { width: 44mm; } .c-mid { width: 30mm; }
  .grid th, .grid td { border: .3mm solid #888; padding: .8mm 1.5mm; }
  .grid .sides th { font-size: 11pt; text-align: left; padding: 1.2mm 2mm; }
  .grid .sides th:nth-child(2) { border: none; }
  .grid .sides .aka { border-left: 3mm solid #c8102e; }
  .grid .sides .shiro { text-align: right; border-right: 3mm solid #bbb; }
  .grid .cols th { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: #555; text-align: center; }
  .grid tbody td { height: 16mm; }
  .grid.single tbody td { height: 22mm; }
  .grid .player { font-size: 11pt; }
  .grid .player.red { text-align: right; }
  .grid .mid { text-align: center; vertical-align: top; background: #f4f4f4; }
  .grid .pos { font-size: 7.5pt; text-transform: uppercase; letter-spacing: .04em; color: #444; }
  .result { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1.5mm 6mm; margin-top: 2mm; font-size: 9.5pt; }
  .result .k { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: #555; margin-right: 1mm; }
  .check { white-space: nowrap; margin-right: 3mm; }
  .check::before { content: ""; display: inline-block; width: 3.2mm; height: 3.2mm; border: .3mm solid #111; margin-right: 1mm; vertical-align: -.4mm; }
  .num-box { display: inline-block; width: 8mm; height: 5.5mm; border: .3mm solid #111; vertical-align: middle; margin: 0 .8mm; }
  .empty { font-size: 12pt; margin-top: 10mm; }
  @media screen { body { padding: 10mm; max-width: 297mm; margin: 0 auto; } }
</style></head>
<body>
  <header>
    <div><div class="tournament">${esc(d.tournamentName)}</div><h1>${esc(d.divisionName)} · score sheets</h1></div>
    <div class="meta-line">${esc(rulesLine(d.rules))}<br>${d.blank ? 'Blank sheets' : `${list.length} match${list.length === 1 ? '' : 'es'} not played yet`} · generated ${esc(generated)}</div>
  </header>
  <p class="legend">Points: M men · K kote · D do · T tsuki · H from hansoku — circle the first point. ▲ one per hansoku. Between the points: E encho · Hantei · × hikiwake, or write Fusensho / Kiken.</p>
  ${sheets || '<p class="empty">Every match in this division has been played.</p>'}
</body></html>`;
}
