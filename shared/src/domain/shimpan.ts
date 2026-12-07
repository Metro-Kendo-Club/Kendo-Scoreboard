import { z } from 'zod';

const playerId = z.number().int().positive().nullable();

/**
 * The three shimpan of a match, as player ids: one shushin (lead)
 * and two fukushin. null is a place nobody has noted yet.
 */
export const shimpanIdsSchema = z.object({
  shushin: playerId,
  fukushin: z.tuple([playerId, playerId]),
});
export type ShimpanIds = z.infer<typeof shimpanIdsSchema>;

export const NO_SHIMPAN: ShimpanIds = { shushin: null, fukushin: [null, null] };

/** A shimpan as shown on screens. */
export interface ShimpanPerson {
  playerId: number;
  name: string;
  dojo: string;
  rank: string | null;
}

export interface Shimpan {
  shushin: ShimpanPerson | null;
  fukushin: [ShimpanPerson | null, ShimpanPerson | null];
}

export const shimpanIdList = (s: ShimpanIds): (number | null)[] => [s.shushin, ...s.fukushin];

export const hasShimpan = (s: ShimpanIds | null | undefined): s is ShimpanIds =>
  !!s && shimpanIdList(s).some((x) => x !== null);

export const sameShimpan = (a: ShimpanIds, b: ShimpanIds): boolean =>
  shimpanIdList(a).every((x, i) => x === shimpanIdList(b)[i]);

/** A match's stored JSON → ids; anything unreadable counts as none noted. */
export function parseShimpanIds(json: string | null): ShimpanIds | null {
  if (!json) return null;
  const parsed = shimpanIdsSchema.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : null;
}

/**
 * The shimpan assigned to a court, in no particular position: they rotate through its
 * shushin and fukushin. Pickers offer them first for that court's matches.
 */
export const courtShimpanPoolSchema = z.object({
  playerIds: z
    .array(z.number().int().positive())
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'Each shimpan can be in a pool only once'),
});
export type CourtShimpanPool = z.infer<typeof courtShimpanPoolSchema>;

/** A court's stored pool JSON → player ids; anything unreadable counts as an empty pool. */
export function parseShimpanPool(json: string | null): number[] {
  if (!json) return [];
  const parsed = courtShimpanPoolSchema.shape.playerIds.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : [];
}

/** Ids → people, with a lookup of the tournament's players. */
export function resolveShimpan(
  ids: ShimpanIds | null,
  person: (playerId: number) => ShimpanPerson | undefined,
): Shimpan | null {
  if (!hasShimpan(ids)) return null;
  const one = (id: number | null) => (id === null ? null : (person(id) ?? null));
  return { shushin: one(ids.shushin), fukushin: [one(ids.fukushin[0]), one(ids.fukushin[1])] };
}

export const toShimpanIds = (s: Shimpan | null | undefined): ShimpanIds =>
  s
    ? {
        shushin: s.shushin?.playerId ?? null,
        fukushin: [s.fukushin[0]?.playerId ?? null, s.fukushin[1]?.playerId ?? null],
      }
    : NO_SHIMPAN;

/** "shushin Tanaka; fukushin Cruz and —" with a name for each id (— where nobody is noted). */
export function formatShimpan(ids: ShimpanIds, name: (playerId: number) => string): string {
  const n = (id: number | null) => (id === null ? '—' : name(id));
  return `shushin ${n(ids.shushin)}; fukushin ${n(ids.fukushin[0])} and ${n(ids.fukushin[1])}`;
}

/**
 * Shimpan who share a dojo with someone competing in the match: a note for the organisers,
 * never a reason to refuse. `competitors` are the players fighting (both sides, every
 * position of a team match).
 */
export function shimpanDojoNotes(
  shimpan: readonly (ShimpanPerson | null | undefined)[],
  competitors: readonly { name: string; dojo: string }[],
): string[] {
  const norm = (d: string) => d.trim().toLowerCase();
  const notes: string[] = [];
  for (const s of shimpan) {
    if (!s || !norm(s.dojo)) continue;
    const same = competitors.filter((c) => norm(c.dojo) === norm(s.dojo));
    if (same.length === 0) continue;
    const names = same.map((c) => c.name);
    const list =
      names.length > 2 ? `${names.slice(0, 2).join(', ')} and others` : names.join(' and ');
    notes.push(`${s.name} is from ${s.dojo}, like ${list}.`);
  }
  return notes;
}
