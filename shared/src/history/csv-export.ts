import { courtLetter } from '../domain/types.js';
import { RESULT_LABELS } from '../realtime/labels.js';
import { formatSideScore, formatTeamSide, type MatchHistoryDto } from './history.js';

const STATUS_LABELS = {
  scheduled: 'Waiting',
  on_deck: 'Next up',
  in_progress: 'In progress',
  completed: 'Finished',
} as const;

/**
 * One CSV cell. Quotes when needed, and defuses values a spreadsheet would run as a
 * formula (a player named "=HYPERLINK(...)" must stay text).
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  // BOM so Excel reads accents and kanji as UTF-8; CRLF line endings for Excel too.
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const isoLocal = (ms: number | null) => {
  if (ms === null) return '';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** Match history as a spreadsheet: one row per match. */
export function historyCsv(matches: readonly MatchHistoryDto[]): string {
  const header = [
    'Match',
    'Division',
    'Round',
    'Court',
    'Red',
    'Red dojo',
    'White',
    'White dojo',
    'Status',
    'Winner',
    'Result',
    'Red points',
    'White points',
    'Red hansoku',
    'White hansoku',
    'Encho',
    'Finished at',
    'Shushin',
    'Fukushin 1',
    'Fukushin 2',
  ];
  const rows = matches.map((m) => {
    const winner = m.status === 'completed' && m.winnerSide ? m[m.winnerSide] : null;
    return [
      m.matchNumber,
      m.divisionName,
      m.roundLabel,
      m.courtNumber !== null ? courtLetter(m.courtNumber) : null,
      m.red?.name,
      m.red?.dojo,
      m.white?.name,
      m.white?.dojo,
      STATUS_LABELS[m.status],
      winner?.name,
      m.status === 'completed' && m.resultType ? RESULT_LABELS[m.resultType] : '',
      ...(m.team
        ? // A team match: bout wins and ippon; per-bout fouls and encho don't sum up.
          [formatTeamSide(m.team, 'red'), formatTeamSide(m.team, 'white'), '', '', '']
        : [
            m.score ? formatSideScore(m.score, 'red') : '',
            m.score ? formatSideScore(m.score, 'white') : '',
            m.score?.hansoku.red,
            m.score?.hansoku.white,
            m.score ? (m.score.encho ? 'Yes' : 'No') : '',
          ]),
      isoLocal(m.completedAt),
      m.shimpan?.shushin?.name,
      m.shimpan?.fukushin[0]?.name,
      m.shimpan?.fukushin[1]?.name,
    ];
  });
  return toCsv([header, ...rows]);
}
