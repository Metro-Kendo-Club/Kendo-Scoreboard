import { TEAM_POSITIONS, teamPositions, type TeamSize } from '../domain/types.js';
import { parseCsv } from './csv.js';

export interface RosterMember {
  name: string;
  rank: string | null;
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

/**
 * Read a team roster pasted from a spreadsheet laid out as `Team` followed by one column
 * per position (Senpo, Jiho, Chuken, Fukusho, Taisho; or Senpo, Chuken, Taisho for a
 * 3-person team), one row per team. A header row is skipped. A team cell that is only a
 * number becomes `${numberPrefix} N`.
 */
export function parseTeamRoster(
  text: string,
  numberPrefix = 'Team',
  size: TeamSize = 5,
): RosterParseResult {
  const teams: RosterTeam[] = [];
  const errors: RosterParseResult['errors'] = [];
  const seen = new Set<string>();
  parseCsv(text).forEach((row, i) => {
    const line = i + 1;
    if (row.every((c) => c.trim() === '')) return;
    const first = (row[0] ?? '').replace(/\s+/g, ' ').trim();
    const isHeader = row.some((c) => c.trim().toLowerCase() === TEAM_POSITIONS[0]);
    if (isHeader) return;
    if (!first) {
      errors.push({ line, message: 'Missing team name' });
      return;
    }
    const name = /^\d+$/.test(first) ? `${numberPrefix.trim()} ${Number(first)}`.trim() : first;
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
