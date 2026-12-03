import { MAX_COURTS, type TournamentDto, courtLetter } from '@kendo/shared';
import { useState } from 'react';
import { api } from './api.js';
import { Button, Card, ErrorText, Field, inputClass, useAction } from './ui.js';

/** Shown when there is no tournament yet, and for "start a new tournament". */
export function CreateTournamentForm({ onCancel }: { onCancel?: () => void }) {
  const [name, setName] = useState('');
  const [courtCount, setCourtCount] = useState('4');
  const create = useAction();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await create.run(() =>
          api('POST', '/api/tournament', { name, courtCount: Number(courtCount) }),
        );
        if (ok) onCancel?.();
      }}
    >
      <Field label="Tournament name">
        <input
          className={inputClass}
          value={name}
          autoFocus
          placeholder="e.g. National Kendo Championships 2026"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Number of courts">
        <input
          className={inputClass}
          inputMode="numeric"
          value={courtCount}
          onChange={(e) => setCourtCount(e.target.value)}
        />
      </Field>
      <ErrorText error={create.error} />
      <div className="flex gap-2">
        <Button type="submit" tone="primary" disabled={create.pending || !name.trim()}>
          Create tournament
        </Button>
        {onCancel && (
          <Button tone="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

export function SetupTab({ tournament }: { tournament: TournamentDto }) {
  const [name, setName] = useState(tournament.name);
  const [courtCount, setCourtCount] = useState(String(tournament.courts.length));
  const [startingNew, setStartingNew] = useState(false);
  const save = useAction();

  return (
    <div className="grid max-w-2xl gap-4">
      <Card title="Tournament">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save.run(() =>
              api('PATCH', '/api/tournament', { name, courtCount: Number(courtCount) }),
            );
          }}
        >
          <Field label="Name">
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field
            label="Number of courts"
            hint={`1–${MAX_COURTS}. Courts can only be removed once their matches are moved away.`}
          >
            <input
              className={inputClass}
              inputMode="numeric"
              value={courtCount}
              onChange={(e) => setCourtCount(e.target.value)}
            />
          </Field>
          <ErrorText error={save.error} />
          <div>
            <Button type="submit" tone="primary" disabled={save.pending}>
              Save
            </Button>
          </div>
        </form>
      </Card>

      <Card title="Screens">
        <p className="mb-3 text-sm text-neutral-400">
          Open these on the tablets and display screens at each court. Use this laptop's network
          address (printed when the server starts) instead of “localhost” on other devices.
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {tournament.courts.map((c) => (
            <li key={c.id} className="flex items-center gap-2 rounded-lg bg-neutral-800 p-2">
              <span className="flex-1 font-semibold">Court {courtLetter(c.number)}</span>
              <a
                className="text-emerald-400 underline"
                href={`/court/${c.number}/operator`}
                target="_blank"
                rel="noreferrer"
              >
                Operator
              </a>
              <a
                className="text-emerald-400 underline"
                href={`/court/${c.number}/display`}
                target="_blank"
                rel="noreferrer"
              >
                Display
              </a>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Start a new tournament">
        {startingNew ? (
          <CreateTournamentForm onCancel={() => setStartingNew(false)} />
        ) : (
          <>
            <p className="mb-3 text-sm text-neutral-400">
              Creates a fresh tournament with new courts. The current one is kept in the database
              for history but no longer shown here.
            </p>
            <Button tone="danger" onClick={() => setStartingNew(true)}>
              Start new tournament…
            </Button>
          </>
        )}
      </Card>
    </div>
  );
}
