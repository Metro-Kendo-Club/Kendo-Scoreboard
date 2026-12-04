import {
  TEAM_POSITIONS,
  teamPositions,
  type TeamPosition,
  type TeamSize,
} from '../domain/types.js';
import { parseCsv } from './csv.js';

export interface RosterMember {
  name: string;
  rank: string | null;
  /** Only set by the one-player-per-row layout, which has a dojo column. */
  dojo?: string;
}

export interface RosterTeam {
  /** 1-based line number in the pasted text, for messages. */
  line: number;
  name: string;
  /** One per position of the team size, senpo to taisho; null leaves the position empty. */
  members: (RosterMember | null)[];
}

export interface RosterParseResult {
  teams: RosterTeam[];
  /** Lines that could not be read, with the reason. */
  errors: { line: number; message: string }[];
}

/**
 * "Chi Señires (1st Kyu)" → name and rank. The rank is the last bracketed group and
 * may itself contain brackets: "Jaime Filart (Mudansha (No Rank))".
 */
export function parseNameRank(cell: string): RosterMember | null {
  const text = cell.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.endsWith(')')) {
    let depth = 0;
    for (let i = text.length - 1; i >= 0; i--) {
      if (text[i] === ')') depth++;
      else if (text[i] === '(' && --depth === 0) {
        const name = text.slice(0, i).trim();
        const rank = text.slice(i + 1, -1).trim();
        if (name) return { name, rank: rank || null };
        break;
      }
    }
  }
  return { name: text, rank: null };
}

const clean = (cell: string | undefined) => (cell ?? '').replace(/\s+/g, ' ').trim();

const teamName = (cell: string, numberPrefix: string) =>
  /^\d+$/.test(cell) ? `${numberPrefix.trim()} ${Number(cell)}`.trim() : cell;

const PLAYER_ROW_HEADERS = {
  team: ['team', 'team name'],
  position: ['position', 'pos'],
  name: ['name', 'player', 'player name', 'full name', 'competitor'],
  dojo: ['dojo', 'club', 'affiliation'],
  rank: ['rank', 'grade', 'dan'],
} as const;

/**
 * Read a team roster pasted from a spreadsheet, in either layout:
 *
 * - One team per row: `Team` followed by one column per position (Senpo, Jiho, Chuken,
 *   Fukusho, Taisho; or Senpo, Chuken, Taisho for a 3-person team), each cell
 *   "Name (Rank)". A header row is skipped.
 * - One player per row, when the header row has team, position and name columns; dojo
 *   and rank columns are optional. Position is the position's name or its number (1 is
 *   senpo).
 *
 * A team cell that is only a number becomes `${numberPrefix} N`.
 */
export function parseTeamRoster(
  text: string,
  numberPrefix = 'Team',
  size: TeamSize = 5,
): RosterParseResult {
  const table = parseCsv(text);
  const headerAt = table.findIndex((row) => row.some((c) => c.trim() !== ''));
  const header = (table[headerAt] ?? []).map((c) => clean(c).toLowerCase());
  const column = (col: keyof typeof PLAYER_ROW_HEADERS) =>
    header.findIndex((c) => (PLAYER_ROW_HEADERS[col] as readonly string[]).includes(c));
  if (column('team') !== -1 && column('position') !== -1 && column('name') !== -1) {
    return parsePlayerRows(table, headerAt, numberPrefix, size, {
      team: column('team'),
      position: column('position'),
      name: column('name'),
      dojo: column('dojo'),
      rank: column('rank'),
    });
  }

  const teams: RosterTeam[] = [];
  const errors: RosterParseResult['errors'] = [];
  const seen = new Set<string>();
  table.forEach((row, i) => {
    const line = i + 1;
    if (row.every((c) => c.trim() === '')) return;
    const first = (row[0] ?? '').replace(/\s+/g, ' ').trim();
    const isHeader = row.some((c) => c.trim().toLowerCase() === TEAM_POSITIONS[0]);
    if (isHeader) return;
    if (!first) {
      errors.push({ line, message: 'Missing team name' });
      return;
    }
    const name = teamName(first, numberPrefix);
    const key = name.toLowerCase();
    if (seen.has(key)) {
      errors.push({ line, message: `${name} appears more than once` });
      return;
    }
    seen.add(key);
    // Players past the last position usually mean a 5-person sheet in a 3-person division.
    if (row.slice(size + 1).some((c) => c.trim() !== '')) {
      errors.push({ line, message: `${name} has more than ${size} players` });
      return;
    }
    const members = teamPositions(size).map((_, p) => parseNameRank(row[p + 1] ?? ''));
    if (members.every((m) => m === null)) {
      errors.push({ line, message: `${name} has no players` });
      return;
    }
    teams.push({ line, name, members });
  });
  return { teams, errors };
}

/** The one-player-per-row layout: team, position, name, and optionally dojo and rank. */
function parsePlayerRows(
  table: string[][],
  headerAt: number,
  numberPrefix: string,
  size: TeamSize,
  col: Record<keyof typeof PLAYER_ROW_HEADERS, number>,
): RosterParseResult {
  const positions = teamPositions(size);
  const byName = new Map<string, RosterTeam>();
  const errors: RosterParseResult['errors'] = [];
  const cell = (row: string[], i: number) => (i >= 0 ? clean(row[i]) : '');

  table.forEach((row, i) => {
    const line = i + 1;
    if (i <= headerAt || row.every((c) => c.trim() === '')) return;
    const team = cell(row, col.team);
    if (!team) return errors.push({ line, message: 'Missing team name' });
    const name = teamName(team, numberPrefix);
    const positionText = cell(row, col.position).toLowerCase();
    const position = /^\d+$/.test(positionText)
      ? Number(positionText) - 1
      : positions.indexOf(positionText as TeamPosition);
    if (position < 0 || position >= positions.length) {
      return errors.push({
        line,
        message: `“${cell(row, col.position)}” is not a position in a ${size}-person team`,
      });
    }
    // A rank column wins; otherwise the name may carry it as "Name (Rank)".
    const member = parseNameRank(cell(row, col.name));
    if (!member) return errors.push({ line, message: 'Missing player name' });
    const rank = cell(row, col.rank);
    const dojo = cell(row, col.dojo);
    const parsed: RosterMember = {
      name: rank ? clean(row[col.name]) : member.name,
      rank: rank || member.rank,
      ...(dojo && { dojo }),
    };

    let entry = byName.get(name.toLowerCase());
    if (!entry) {
      entry = { line, name, members: positions.map(() => null) };
      byName.set(name.toLowerCase(), entry);
    }
    if (entry.members[position]) {
      return errors.push({
        line,
        message: `${name} already has a ${positions[position]}`,
      });
    }
    entry.members[position] = parsed;
  });
  return { teams: [...byName.values()], errors };
}
