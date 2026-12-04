import type { PlayerDto } from '@kendo/shared';
import { useMemo, useState } from 'react';
import { api, ApiFailure } from './api.js';
import { MatchLogDialog, PlayerHistoryDialog } from './HistoryDialogs.js';
import { ImportPanel } from './ImportPanel.js';
import { Button, Card, Empty, ErrorText, Field, inputClass, useAction } from './ui.js';

interface Draft {
  name: string;
  dojo: string;
  rank: string;
  notes: string;
  isShimpan: boolean;
}

const blank = (dojo = ''): Draft => ({ name: '', dojo, rank: '', notes: '', isShimpan: false });

/** "Can be a shimpan" tick box; a player can both compete and judge. */
function ShimpanCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-4 accent-emerald-500"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      Shimpan (can referee matches)
    </label>
  );
}

export function PlayersTab({ players, version }: { players: PlayerDto[]; version: number }) {
  const [historyOf, setHistoryOf] = useState<number | null>(null);
  const [logOf, setLogOf] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>(blank());
  const [duplicate, setDuplicate] = useState<PlayerDto | null>(null);
  const [filter, setFilter] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const add = useAction();

  const submit = async (allowDuplicate: boolean) => {
    setDuplicate(null);
    await add.run(async () => {
      try {
        await api('POST', '/api/players', { ...draft, allowDuplicate });
        // Keep the dojo: players are usually entered club by club.
        setDraft({ ...blank(draft.dojo), isShimpan: draft.isShimpan });
      } catch (e) {
        if (e instanceof ApiFailure && e.code === 'DUPLICATE_PLAYER' && e.existing) {
          setDuplicate(e.existing);
          return;
        }
        throw e;
      }
    });
  };

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? players.filter((p) => `${p.name} ${p.dojo}`.toLowerCase().includes(q)) : players;
  }, [players, filter]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(18rem,24rem)_1fr]">
      <div className="flex flex-col gap-4">
        <Card title="Add player">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(false);
            }}
          >
            <Field label="Name">
              <input
                className={inputClass}
                value={draft.name}
                autoFocus
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Field>
            <Field label="Dojo / club" hint="Kept after adding, for entering a whole club">
              <input
                className={inputClass}
                value={draft.dojo}
                onChange={(e) => setDraft({ ...draft, dojo: e.target.value })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Rank (optional)">
                <input
                  className={inputClass}
                  value={draft.rank}
                  placeholder="e.g. 2 dan"
                  onChange={(e) => setDraft({ ...draft, rank: e.target.value })}
                />
              </Field>
              <Field label="Notes (optional)">
                <input
                  className={inputClass}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                />
              </Field>
            </div>
            <ShimpanCheckbox
              checked={draft.isShimpan}
              onChange={(isShimpan) => setDraft({ ...draft, isShimpan })}
            />
            {duplicate && (
              <div className="rounded-lg border border-amber-500 bg-amber-500/10 p-3 text-sm">
                <p className="mb-2">
                  <strong>{duplicate.name}</strong>
                  {duplicate.dojo && ` (${duplicate.dojo})`} is already registered. Add another
                  player with the same name anyway?
                </p>
                <div className="flex gap-2">
                  <Button size="sm" tone="primary" onClick={() => submit(true)}>
                    Add anyway
                  </Button>
                  <Button size="sm" tone="ghost" onClick={() => setDuplicate(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            <ErrorText error={add.error} />
            <Button type="submit" tone="primary" disabled={add.pending || !draft.name.trim()}>
              Add player
            </Button>
          </form>
        </Card>
        <ImportPanel />
      </div>

      <Card
        title={`Players (${players.length})`}
        actions={
          <input
            className={`${inputClass} max-w-64`}
            placeholder="Search name or dojo"
            aria-label="Search players"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        }
      >
        {shown.length === 0 ? (
          <Empty>{players.length === 0 ? 'No players yet.' : 'No players match.'}</Empty>
        ) : (
          <ul className="divide-y divide-neutral-800">
            {shown.map((p) =>
              editingId === p.id ? (
                <PlayerEditor key={p.id} player={p} onDone={() => setEditingId(null)} />
              ) : (
                <PlayerRow
                  key={p.id}
                  player={p}
                  onEdit={() => setEditingId(p.id)}
                  onHistory={() => setHistoryOf(p.id)}
                />
              ),
            )}
          </ul>
        )}
      </Card>
      {historyOf !== null && (
        <PlayerHistoryDialog
          playerId={historyOf}
          version={version}
          onClose={() => setHistoryOf(null)}
          onOpenMatch={(id) => {
            setHistoryOf(null);
            setLogOf(id);
          }}
        />
      )}
      {logOf !== null && (
        <MatchLogDialog matchId={logOf} version={version} onClose={() => setLogOf(null)} />
      )}
    </div>
  );
}

function PlayerRow({
  player,
  onEdit,
  onHistory,
}: {
  player: PlayerDto;
  onEdit: () => void;
  onHistory: () => void;
}) {
  const del = useAction();
  return (
    <li className="flex flex-wrap items-center gap-3 py-2">
      <div className="min-w-0 grow">
        <p className="font-semibold wrap-break-word">
          {player.name}
          {player.rank && <span className="ml-2 text-sm text-neutral-400">{player.rank}</span>}
          {player.isShimpan && (
            <span className="ml-2 rounded-full bg-sky-900/60 px-2 py-0.5 align-middle text-xs font-semibold text-sky-200">
              Shimpan
            </span>
          )}
        </p>
        <p className="text-sm wrap-break-word text-neutral-400">
          {player.dojo || 'No dojo'}
          {player.matchCount > 0 &&
            ` · ${player.matchCount} match${player.matchCount > 1 ? 'es' : ''}`}
          {player.notes && ` · ${player.notes}`}
        </p>
      </div>
      <ErrorText error={del.error} />
      <div className="flex gap-3">
        <Button size="sm" onClick={onHistory}>
          History
        </Button>
        <Button size="sm" onClick={onEdit}>
          Edit
        </Button>
        <Button
          size="sm"
          tone="ghost"
          disabled={del.pending || player.matchCount > 0}
          title={
            player.matchCount > 0 ? 'In a match; delete the match first' : `Delete ${player.name}`
          }
          onClick={() =>
            window.confirm(`Delete ${player.name}?`) &&
            del.run(() => api('DELETE', `/api/players/${player.id}`))
          }
        >
          Delete
        </Button>
      </div>
    </li>
  );
}

function PlayerEditor({ player, onDone }: { player: PlayerDto; onDone: () => void }) {
  const [draft, setDraft] = useState<Draft>({
    name: player.name,
    dojo: player.dojo,
    rank: player.rank ?? '',
    notes: player.notes ?? '',
    isShimpan: player.isShimpan,
  });
  const save = useAction();
  return (
    <li className="py-3">
      <form
        className="grid gap-2 sm:grid-cols-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await save.run(() => api('PUT', `/api/players/${player.id}`, draft))) onDone();
        }}
      >
        <input
          className={inputClass}
          aria-label="Name"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <input
          className={inputClass}
          aria-label="Dojo"
          value={draft.dojo}
          onChange={(e) => setDraft({ ...draft, dojo: e.target.value })}
        />
        <input
          className={inputClass}
          aria-label="Rank"
          placeholder="Rank"
          value={draft.rank}
          onChange={(e) => setDraft({ ...draft, rank: e.target.value })}
        />
        <input
          className={inputClass}
          aria-label="Notes"
          placeholder="Notes"
          value={draft.notes}
          onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
        />
        <div className="sm:col-span-4">
          <ShimpanCheckbox
            checked={draft.isShimpan}
            onChange={(isShimpan) => setDraft({ ...draft, isShimpan })}
          />
        </div>
        <div className="flex gap-2 sm:col-span-4">
          <Button type="submit" size="sm" tone="primary" disabled={save.pending}>
            Save
          </Button>
          <Button size="sm" tone="ghost" onClick={onDone}>
            Cancel
          </Button>
          <ErrorText error={save.error} />
        </div>
      </form>
    </li>
  );
}
