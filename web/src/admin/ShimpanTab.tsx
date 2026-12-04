import {
  courtLetter,
  NO_SHIMPAN,
  toShimpanIds,
  type CourtBoardDto,
  type PlayerDto,
  type ShimpanIds,
  type TournamentDto,
} from '@kendo/shared';
import { useState } from 'react';
import { ShimpanFields } from '../components/ShimpanFields.js';
import { api } from './api.js';
import { Button, Card, Empty, ErrorText, Field, inputClass, useAction } from './ui.js';

/**
 * Who referees: the tournament's shimpan-cho, the people who can be shimpan, and each
 * court's default shimpan. Each match starts with its court's defaults when it is loaded,
 * and can be changed on its own from the match editor or the operator screen.
 */
export function ShimpanTab({
  tournament,
  players,
  board,
}: {
  tournament: TournamentDto;
  players: PlayerDto[];
  board: CourtBoardDto[];
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(20rem,28rem)_1fr]">
      <div className="flex flex-col gap-4">
        <ShimpanChoCard tournament={tournament} players={players} />
        <ShimpanListCard players={players} />
      </div>
      <Card
        title="Default shimpan for each court"
        subtitle="Each match starts with its court's shimpan when it is loaded. Change them here as panels rotate; matches already played keep theirs."
      >
        <div className="flex flex-col divide-y divide-neutral-800">
          {board.map((b) => (
            <CourtDefaults key={b.court.id} entry={b} players={players} />
          ))}
        </div>
      </Card>
    </div>
  );
}

function ShimpanChoCard({
  tournament,
  players,
}: {
  tournament: TournamentDto;
  players: PlayerDto[];
}) {
  const save = useAction();
  const shimpan = players.filter((p) => p.isShimpan);
  const others = players.filter((p) => !p.isShimpan);
  const option = (p: PlayerDto) => (
    <option key={p.id} value={p.id}>
      {p.name}
      {p.dojo ? ` · ${p.dojo}` : ''}
      {p.rank ? ` (${p.rank})` : ''}
    </option>
  );
  return (
    <Card title="Shimpan-cho" subtitle="The head referee of the tournament.">
      <select
        className={inputClass}
        aria-label="Shimpan-cho"
        disabled={save.pending}
        value={tournament.shimpanCho?.playerId ?? ''}
        onChange={(e) =>
          void save.run(() =>
            api('PATCH', '/api/tournament', {
              shimpanChoId: e.target.value ? Number(e.target.value) : null,
            }),
          )
        }
      >
        <option value="">Not noted</option>
        {shimpan.length > 0 && <optgroup label="Shimpan">{shimpan.map(option)}</optgroup>}
        {others.length > 0 && <optgroup label="Other players">{others.map(option)}</optgroup>}
      </select>
      <ErrorText error={save.error} />
    </Card>
  );
}

function ShimpanListCard({ players }: { players: PlayerDto[] }) {
  const [draft, setDraft] = useState({ name: '', dojo: '', rank: '' });
  const [markId, setMarkId] = useState('');
  const add = useAction();
  const mark = useAction();
  const shimpan = players.filter((p) => p.isShimpan);
  const others = players.filter((p) => !p.isShimpan);
  const setShimpan = (p: PlayerDto, isShimpan: boolean) =>
    api('PUT', `/api/players/${p.id}`, {
      name: p.name,
      dojo: p.dojo,
      rank: p.rank,
      notes: p.notes,
      isShimpan,
      allowDuplicate: true,
    });

  return (
    <Card
      title={`Shimpan (${shimpan.length})`}
      subtitle="Anyone can be a shimpan, including players who also compete."
    >
      {shimpan.length === 0 ? (
        <Empty>No shimpan yet.</Empty>
      ) : (
        <ul className="mb-4 divide-y divide-neutral-800">
          {shimpan.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold break-words">
                  {p.name}
                  {p.rank && (
                    <span className="ml-2 text-sm font-normal text-neutral-400">{p.rank}</span>
                  )}
                </p>
                <p className="text-sm break-words text-neutral-400">
                  {p.dojo || 'No dojo'}
                  {p.matchCount > 0 && ' · also competing'}
                </p>
              </div>
              <Button
                size="sm"
                tone="ghost"
                disabled={mark.pending}
                title={`Take ${p.name} off the shimpan list`}
                onClick={() => void mark.run(() => setShimpan(p, false))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ErrorText error={mark.error} />

      <div className="mt-2 flex flex-col gap-2 border-t border-neutral-800 pt-4">
        <p className="text-sm font-medium text-neutral-300">Add a registered player</p>
        <div className="flex gap-2">
          <select
            className={inputClass}
            aria-label="Player to add as shimpan"
            value={markId}
            onChange={(e) => setMarkId(e.target.value)}
          >
            <option value="">Choose a player…</option>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.dojo ? ` · ${p.dojo}` : ''}
              </option>
            ))}
          </select>
          <Button
            disabled={mark.pending || !markId}
            onClick={async () => {
              const p = others.find((x) => x.id === Number(markId));
              if (p && (await mark.run(() => setShimpan(p, true)))) setMarkId('');
            }}
          >
            Add
          </Button>
        </div>
      </div>

      <form
        className="mt-4 flex flex-col gap-3 border-t border-neutral-800 pt-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await add.run(() =>
            api('POST', '/api/players', { ...draft, isShimpan: true }),
          );
          if (ok) setDraft({ name: '', dojo: draft.dojo, rank: '' });
        }}
      >
        <p className="text-sm font-medium text-neutral-300">Add someone who is only refereeing</p>
        <Field label="Name">
          <input
            className={inputClass}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dojo / club">
            <input
              className={inputClass}
              value={draft.dojo}
              onChange={(e) => setDraft({ ...draft, dojo: e.target.value })}
            />
          </Field>
          <Field label="Rank (optional)">
            <input
              className={inputClass}
              value={draft.rank}
              placeholder="e.g. 6 dan"
              onChange={(e) => setDraft({ ...draft, rank: e.target.value })}
            />
          </Field>
        </div>
        <ErrorText error={add.error} />
        <div>
          <Button type="submit" tone="primary" disabled={add.pending || !draft.name.trim()}>
            Add shimpan
          </Button>
        </div>
      </form>
    </Card>
  );
}

function CourtDefaults({ entry, players }: { entry: CourtBoardDto; players: PlayerDto[] }) {
  const saved = toShimpanIds(entry.defaultShimpan);
  const [draft, setDraft] = useState<ShimpanIds | null>(null);
  const value = draft ?? saved;
  const save = useAction();
  const label = `Court ${courtLetter(entry.court.number)}`;
  return (
    <div className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <h3 className="font-semibold">
        {label}
        {entry.court.name ? ` · ${entry.court.name}` : ''}
      </h3>
      <ShimpanFields
        value={value}
        onChange={setDraft}
        people={players}
        selectClassName={inputClass}
        idPrefix={label}
      />
      <ErrorText error={save.error} />
      {draft && (
        <div className="flex gap-2">
          <Button
            size="sm"
            tone="primary"
            disabled={save.pending}
            onClick={async () => {
              if (await save.run(() => api('PUT', `/api/courts/${entry.court.id}/shimpan`, draft)))
                setDraft(null);
            }}
          >
            Save {label}
          </Button>
          <Button size="sm" tone="ghost" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          {(draft.shushin !== null || draft.fukushin.some((x) => x !== null)) && (
            <Button size="sm" tone="ghost" onClick={() => setDraft(NO_SHIMPAN)}>
              Clear
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
