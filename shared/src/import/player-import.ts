import { playerKey } from '../domain/players.js';
import { parseCsv } from './csv.js';

export interface CsvPlayerRow {
  /** 1-based line number in the file, for messages. */
  line: number;
  name: string;
  dojo: string;
  rank: string | null;
  division: string | null;
}

const HEADER_ALIASES = {
  name: ['name', 'player', 'player name', 'full name', 'competitor'],
  dojo: ['dojo', 'club', 'team', 'affiliation'],
  division: ['division', 'category', 'event'],
  rank: ['rank', 'grade', 'dan'],
} as const;

type Column = keyof typeof HEADER_ALIASES;

/**
 * Read player rows from CSV text. With a header row, columns are matched by name
 * (name, dojo/club, division/category, rank); without one, columns are taken in the
 * order name, dojo, division.
 */
export function readPlayerCsv(text: string): CsvPlayerRow[] {
  const table = parseCsv(text);
  const first = table[0]?.map((c) => c.trim().toLowerCase()) ?? [];
  const find = (col: Column) =>
    first.findIndex((c) => (HEADER_ALIASES[col] as readonly string[]).includes(c));
  const hasHeader = find('name') !== -1;
  const index: Record<Column, number> = hasHeader
    ? { name: find('name'), dojo: find('dojo'), division: find('division'), rank: find('rank') }
    : { name: 0, dojo: 1, division: 2, rank: -1 };

  const cell = (row: string[], col: Column) => {
    const i = index[col];
    return i >= 0 ? (row[i] ?? '').replace(/\s+/g, ' ').trim() : '';
  };

  const rows: CsvPlayerRow[] = [];
  table.forEach((row, i) => {
    if (hasHeader && i === 0) return;
    if (row.every((c) => c.trim() === '')) return; // blank line
    rows.push({
      line: i + 1,
      name: cell(row, 'name'),
      dojo: cell(row, 'dojo'),
      rank: cell(row, 'rank') || null,
      division: cell(row, 'division') || null,
    });
  });
  return rows;
}

export type ImportRowStatus = 'new' | 'existing' | 'repeat' | 'invalid';

export interface ImportPreviewRow extends CsvPlayerRow {
  status: ImportRowStatus;
  /** Why the row is skipped or matched. */
  message: string | null;
  /** The registered player this row matches (status 'existing'). */
  existingPlayerId: number | null;
  /** Existing division id, or null if the division will be created (or none given). */
  divisionId: number | null;
  /** A registered player (status 'existing') whose rank the file changes. */
  updatesRank: boolean;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  counts: Record<ImportRowStatus, number>;
  /** Division names in the file that do not exist yet and will be created. */
  newDivisions: string[];
}

export const MAX_IMPORT_ROWS = 2000;

/**
 * Decide what importing each row would do, without changing anything. The server runs
 * this for the preview and again at commit time, so the preview cannot go stale.
 */
export function planPlayerImport(
  rows: readonly CsvPlayerRow[],
  existingPlayers: readonly { id: number; name: string; dojo: string; rank?: string | null }[],
  existingDivisions: readonly { id: number; name: string }[],
): ImportPreview {
  const byKey = new Map(existingPlayers.map((p) => [playerKey(p.name, p.dojo), p]));
  const divisionByName = new Map(existingDivisions.map((d) => [d.name.trim().toLowerCase(), d.id]));
  const seenInFile = new Map<string, number>();
  const newDivisions = new Map<string, string>();

  const out = rows.map((r): ImportPreviewRow => {
    const divisionKey = r.division?.toLowerCase() ?? null;
    const divisionId = divisionKey !== null ? (divisionByName.get(divisionKey) ?? null) : null;
    const base = { ...r, existingPlayerId: null, divisionId, message: null, updatesRank: false };

    if (!r.name) return { ...base, status: 'invalid', message: 'Name is missing' };
    if (r.name.length > 100 || r.dojo.length > 100) {
      return { ...base, status: 'invalid', message: 'Name or dojo is longer than 100 characters' };
    }
    if (r.division && r.division.length > 100) {
      return { ...base, status: 'invalid', message: 'Division name is longer than 100 characters' };
    }
    if (
      divisionKey !== null &&
      divisionId === null &&
      r.division &&
      !newDivisions.has(divisionKey)
    ) {
      newDivisions.set(divisionKey, r.division);
    }

    const key = playerKey(r.name, r.dojo);
    const earlier = seenInFile.get(key);
    if (earlier !== undefined) {
      return { ...base, status: 'repeat', message: `Same player as line ${earlier}` };
    }
    seenInFile.set(key, r.line);

    const existing = byKey.get(key);
    if (existing !== undefined) {
      const updatesRank = r.rank !== null && r.rank !== (existing.rank ?? null);
      return {
        ...base,
        status: 'existing',
        existingPlayerId: existing.id,
        updatesRank,
        message: [
          'Already registered',
          updatesRank && `rank ${existing.rank ? `${existing.rank} → ` : 'set to '}${r.rank}`,
          r.division && 'will be entered in the division',
        ]
          .filter(Boolean)
          .join('; '),
      };
    }
    return { ...base, status: 'new' };
  });

  const counts: Record<ImportRowStatus, number> = { new: 0, existing: 0, repeat: 0, invalid: 0 };
  for (const r of out) counts[r.status]++;
  return { rows: out, counts, newDivisions: [...newDivisions.values()] };
}
