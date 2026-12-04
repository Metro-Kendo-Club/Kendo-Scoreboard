import {
  courtLetter,
  shimpanDojoNotes,
  type AdminMatchDto,
  type MatchSummary,
  type PlayerDto,
  type ShimpanIds,
} from '@kendo/shared';

const ROLES = [
  { label: 'Shushin', get: (s: ShimpanIds) => s.shushin },
  { label: 'Fukushin 1', get: (s: ShimpanIds) => s.fukushin[0] },
  { label: 'Fukushin 2', get: (s: ShimpanIds) => s.fukushin[1] },
] as const;

function withRole(s: ShimpanIds, role: number, id: number | null): ShimpanIds {
  if (role === 0) return { ...s, shushin: id };
  const fukushin: [number | null, number | null] = [...s.fukushin];
  fukushin[role - 1] = id;
  return { ...s, fukushin };
}

/** Everyone fighting in a match, with their dojo, for the same-dojo note. */
export function matchCompetitors(
  match: MatchSummary | AdminMatchDto,
  people: readonly PlayerDto[],
): { name: string; dojo: string }[] {
  if (match.format !== 'team') {
    return [match.red, match.white].flatMap((c) => (c ? [{ name: c.name, dojo: c.dojo }] : []));
  }
  const byId = new Map(people.map((p) => [p.id, p]));
  return [...(match.lineup?.red ?? []), ...(match.lineup?.white ?? [])].flatMap((m) => {
    const p = m ? byId.get(m.playerId) : undefined;
    return p ? [{ name: p.name, dojo: p.dojo }] : [];
  });
}

/**
 * Pickers for a match's shushin and two fukushin. The court's shimpan pool comes first, then
 * the other shimpan; anyone else registered can be picked too. Same-dojo notes never block
 * saving.
 */
export function ShimpanFields({
  value,
  onChange,
  people,
  courtNumber,
  competitors = [],
  selectClassName,
  disabled,
  idPrefix,
}: {
  value: ShimpanIds;
  onChange: (next: ShimpanIds) => void;
  people: readonly PlayerDto[];
  /** The match's court, whose shimpan pool is listed first; null when it has none. */
  courtNumber: number | null;
  competitors?: readonly { name: string; dojo: string }[];
  selectClassName: string;
  disabled?: boolean;
  /** Labels the selects for screen readers, e.g. "Court A". */
  idPrefix?: string;
}) {
  const inPool = (p: PlayerDto) => courtNumber !== null && p.shimpanCourts.includes(courtNumber);
  const groups = [
    {
      label: `Court ${courtNumber === null ? '' : courtLetter(courtNumber)} shimpan`,
      people: people.filter(inPool),
    },
    { label: 'Other shimpan', people: people.filter((p) => !inPool(p) && p.isShimpan) },
    { label: 'Other players', people: people.filter((p) => !inPool(p) && !p.isShimpan) },
  ];
  const chosen = ROLES.map((r) => r.get(value));
  const byId = new Map(people.map((p) => [p.id, p]));
  const notes = shimpanDojoNotes(
    chosen
      .map((id) => (id === null ? null : byId.get(id)))
      .map((p) => (p ? { playerId: p.id, name: p.name, dojo: p.dojo, rank: p.rank } : null)),
    competitors,
  );
  const option = (p: PlayerDto, current: number | null) => (
    <option key={p.id} value={p.id} disabled={chosen.includes(p.id) && p.id !== current}>
      {p.name}
      {p.dojo ? ` · ${p.dojo}` : ''}
      {p.rank ? ` (${p.rank})` : ''}
    </option>
  );
  return (
    <div className="flex flex-col gap-2">
      {/* One full-width row per role, so long names and dojos are never cut short. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        {ROLES.map((role, i) => {
          const current = chosen[i] ?? null;
          return (
            <label key={role.label} className="contents text-sm">
              <span className="text-sm text-neutral-400">{role.label}</span>
              <select
                className={selectClassName}
                disabled={disabled}
                aria-label={`${idPrefix ? `${idPrefix} ` : ''}${role.label}`}
                value={current ?? ''}
                onChange={(e) =>
                  onChange(withRole(value, i, e.target.value ? Number(e.target.value) : null))
                }
              >
                <option value="">Not noted</option>
                {groups.map(
                  (g) =>
                    g.people.length > 0 && (
                      <optgroup key={g.label} label={g.label}>
                        {g.people.map((p) => option(p, current))}
                      </optgroup>
                    ),
                )}
              </select>
            </label>
          );
        })}
      </div>
      {notes.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-sm text-amber-300">
          {notes.map((n) => (
            <li key={n}>Same dojo: {n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
