import type { DivisionDto, PlayerDto, TeamDto } from '@kendo/shared';
import { useMemo, useState } from 'react';
import { api } from './api.js';
import { Button, Card, ErrorText, Field, inputClass, useAction } from './ui.js';

/**
 * Build one team by name and ticked players. A ticked player fills the first empty position
 * (senpo first); removing one leaves their position empty. The arrows change the order.
 */
export function TeamBuilder({
  division,
  labels,
  players,
  teams,
  editing,
  onDone,
}: {
  division: DivisionDto;
  labels: string[];
  players: PlayerDto[];
  teams: TeamDto[];
  /** The team being edited, or null to create a new one. */
  editing: TeamDto | null;
  onDone: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const size = labels.length;
  /** One slot per position; null is an empty position. */
  const [picked, setPicked] = useState<(number | null)[]>(() =>
    labels.map((_, i) => editing?.members.find((m) => m.position === i)?.playerId ?? null),
  );
  const [query, setQuery] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const action = useAction();
  const filled = picked.filter((x) => x !== null).length;
  const full = filled >= size;

  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  // Which other team in this division each player is already on.
  const teamOf = useMemo(() => {
    const map = new Map<number, string>();
    for (const t of teams) {
      if (t.id === editing?.id) continue;
      for (const m of t.members) map.set(m.playerId, t.name);
    }
    return map;
  }, [teams, editing]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return players
      .filter((p) => !q || [p.name, p.dojo, p.rank ?? ''].some((s) => s.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [players, query]);

  const toggle = (id: number) => {
    setSaved(null);
    setPicked((p) => {
      if (p.includes(id)) return p.map((x) => (x === id ? null : x));
      const empty = p.indexOf(null);
      return empty === -1 ? p : p.map((x, i) => (i === empty ? id : x));
    });
  };
  const move = (i: number, by: -1 | 1) =>
    setPicked((p) => {
      const j = i + by;
      if (j < 0 || j >= p.length) return p;
      const next = [...p];
      [next[i], next[j]] = [p[j] ?? null, p[i] ?? null];
      return next;
    });

  return (
    <Card
      title={editing ? `Edit ${editing.name}` : 'Add a team'}
      subtitle={`Type the team name, then tick its players. They fill the first empty position, from ${labels[0]} to ${labels[size - 1]}.`}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const teamName = name.trim();
          const ok = await action.run(() =>
            api('POST', '/api/teams', {
              divisionId: division.id,
              teamId: editing?.id,
              name: teamName,
              playerIds: picked,
            }),
          );
          if (!ok) return;
          setSaved(editing ? `Saved ${teamName}.` : `Added ${teamName}.`);
          setName('');
          setPicked(labels.map(() => null));
          setQuery('');
          if (editing) onDone();
        }}
      >
        <Field label="Team name">
          <input
            className={inputClass}
            value={name}
            placeholder="e.g. Metro Ken A"
            onChange={(e) => {
              setName(e.target.value);
              setSaved(null);
            }}
          />
        </Field>

        <div>
          <p className="mb-1.5 text-sm font-medium text-neutral-300">
            Line-up ({filled} of {size})
          </p>
          <ol className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
            {labels.map((label, i) => {
              const id = picked[i];
              const p = id != null ? byId.get(id) : undefined;
              return (
                <li key={label} className="flex min-h-11 items-center gap-3 px-3 py-1.5 text-sm">
                  <span className="w-16 shrink-0 text-neutral-400">{label}</span>
                  {p ? (
                    <>
                      <span className="min-w-0 flex-1 font-semibold wrap-break-word">
                        {p.name}
                        {p.rank && (
                          <span className="ml-1.5 font-normal text-neutral-400">{p.rank}</span>
                        )}
                      </span>
                      <Button
                        size="sm"
                        tone="ghost"
                        disabled={i === 0}
                        title="Move up"
                        onClick={() => move(i, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        size="sm"
                        tone="ghost"
                        disabled={i === size - 1}
                        title="Move down"
                        onClick={() => move(i, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        size="sm"
                        tone="ghost"
                        title={`Remove ${p.name}`}
                        onClick={() => toggle(p.id)}
                      >
                        ✕
                      </Button>
                    </>
                  ) : (
                    <span className="text-neutral-500">Empty</span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-neutral-300">Players</p>
          <input
            className={inputClass}
            placeholder="Search name, dojo or rank"
            aria-label="Search players"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {players.length === 0 ? (
            <p className="text-sm text-neutral-400">
              No players registered yet. Add them on the Players page, or import rosters below.
            </p>
          ) : (
            <ul className="max-h-72 divide-y divide-neutral-800 overflow-y-auto rounded-lg border border-neutral-800">
              {shown.map((p) => {
                const checked = picked.includes(p.id);
                const other = teamOf.get(p.id);
                return (
                  <li key={p.id}>
                    <label
                      className={`flex items-center gap-3 px-3 py-2 text-sm ${
                        !checked && full ? 'opacity-50' : 'cursor-pointer hover:bg-neutral-800'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="size-4 accent-emerald-500"
                        checked={checked}
                        disabled={!checked && full}
                        onChange={() => toggle(p.id)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold wrap-break-word">{p.name}</span>
                        <span className="block text-xs wrap-break-word text-neutral-400">
                          {[p.dojo, p.rank].filter(Boolean).join(' · ') || '—'}
                        </span>
                      </span>
                      {checked ? (
                        <span className="text-xs font-semibold text-emerald-300">
                          {labels[picked.indexOf(p.id)]}
                        </span>
                      ) : (
                        other && (
                          <span className="max-w-1/2 text-right text-xs text-amber-300">
                            on {other}
                          </span>
                        )
                      )}
                    </label>
                  </li>
                );
              })}
              {shown.length === 0 && (
                <li className="px-3 py-2 text-sm text-neutral-400">No players match.</li>
              )}
            </ul>
          )}
        </div>

        <ErrorText error={action.error} />
        {saved && (
          <p
            role="status"
            className="rounded-lg bg-emerald-800/40 px-3 py-2 text-sm text-emerald-100"
          >
            {saved}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            tone="primary"
            disabled={action.pending || !name.trim() || filled === 0}
          >
            {editing ? 'Save changes' : 'Add team'}
          </Button>
          {editing && <Button onClick={onDone}>Cancel</Button>}
        </div>
      </form>
    </Card>
  );
}
