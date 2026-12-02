import {
  DEFAULT_RULES,
  formatClock,
  type DivisionDto,
  teamPositions,
  positionLabel,
  type MatchFormat,
  type RulesConfig,
  type TeamSize,
} from '@kendo/shared';
import { useState } from 'react';
import { api } from './api.js';
import { ReportButtons } from './ReportButtons.js';
import {
  Button,
  Card,
  Empty,
  ErrorText,
  Field,
  inputClass,
  minutesToMs,
  msToMinutes,
  useAction,
} from './ui.js';

interface Draft {
  name: string;
  format: MatchFormat;
  teamSize: TeamSize;
  matchMinutes: string;
  pointsToWin: string;
  hansokuPerPoint: string;
  enchoEnabled: boolean;
  /** Blank = unlimited (sudden death). */
  enchoMinutes: string;
}

const toDraft = (name: string, format: MatchFormat, teamSize: TeamSize, r: RulesConfig): Draft => ({
  name,
  format,
  teamSize,
  matchMinutes: String(msToMinutes(r.matchTimeMs)),
  pointsToWin: String(r.pointsToWin),
  hansokuPerPoint: String(r.hansokuPerPoint),
  enchoEnabled: r.enchoEnabled,
  enchoMinutes: r.enchoTimeMs === null ? '' : String(msToMinutes(r.enchoTimeMs)),
});

/** Form values to the API shape; the server validates the numbers. */
const toInput = (d: Draft) => ({
  name: d.name,
  format: d.format,
  teamSize: d.teamSize,
  rules: {
    matchTimeMs: minutesToMs(Number(d.matchMinutes)),
    pointsToWin: Number(d.pointsToWin),
    hansokuPerPoint: Number(d.hansokuPerPoint),
    enchoEnabled: d.enchoEnabled,
    enchoTimeMs: d.enchoMinutes.trim() === '' ? null : minutesToMs(Number(d.enchoMinutes)),
  },
});

export function DivisionsTab({ divisions }: { divisions: DivisionDto[] }) {
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(18rem,26rem)_1fr]">
      <Card title="Add division">
        <DivisionForm
          submitLabel="Add division"
          initial={toDraft('', 'individual', 5, DEFAULT_RULES)}
          resetOnSave
        />
      </Card>
      <Card title={`Divisions (${divisions.length})`}>
        {divisions.length === 0 ? (
          <Empty>No divisions yet. Matches take their rules from a division.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-800">
            {divisions.map((d) =>
              editing === d.id ? (
                <li key={d.id} className="py-3">
                  <DivisionForm
                    submitLabel="Save"
                    initial={toDraft(d.name, d.format, d.teamSize, d.rules)}
                    divisionId={d.id}
                    onDone={() => setEditing(null)}
                  />
                </li>
              ) : (
                <DivisionRow key={d.id} division={d} onEdit={() => setEditing(d.id)} />
              ),
            )}
          </ul>
        )}
      </Card>
    </div>
  );
}

function DivisionRow({ division: d, onEdit }: { division: DivisionDto; onEdit: () => void }) {
  const del = useAction();
  const r = d.rules;
  return (
    <li className="flex flex-wrap items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{d.name}</p>
        <p className="text-sm text-neutral-400">
          {d.format === 'team'
            ? `Teams of ${d.teamSize} · ${d.entryCount} team${d.entryCount === 1 ? '' : 's'} · `
            : ''}
          {formatClock(r.matchTimeMs)} · first to {r.pointsToWin} · hansoku point every{' '}
          {r.hansokuPerPoint} ·{' '}
          {r.enchoEnabled
            ? `encho ${r.enchoTimeMs === null ? 'unlimited' : formatClock(r.enchoTimeMs)}`
            : 'no encho'}
          {d.matchCount > 0 && ` · ${d.matchCount} match${d.matchCount > 1 ? 'es' : ''}`}
        </p>
      </div>
      <ErrorText error={del.error} />
      <ReportButtons divisionId={d.id} />
      <Button size="sm" onClick={onEdit}>
        Edit
      </Button>
      <Button
        size="sm"
        tone="ghost"
        disabled={del.pending || d.matchCount > 0}
        title={d.matchCount > 0 ? 'Has matches' : `Delete ${d.name}`}
        onClick={() =>
          window.confirm(`Delete division ${d.name}?`) &&
          del.run(() => api('DELETE', `/api/divisions/${d.id}`))
        }
      >
        Delete
      </Button>
    </li>
  );
}

function DivisionForm({
  initial,
  submitLabel,
  divisionId,
  resetOnSave,
  onDone,
}: {
  initial: Draft;
  submitLabel: string;
  divisionId?: number;
  resetOnSave?: boolean;
  onDone?: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const save = useAction();
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await save.run(() =>
          divisionId === undefined
            ? api('POST', '/api/divisions', toInput(d))
            : api('PUT', `/api/divisions/${divisionId}`, toInput(d)),
        );
        if (ok && resetOnSave) setD(initial);
        if (ok) onDone?.();
      }}
    >
      <Field label="Name">
        <input
          className={inputClass}
          value={d.name}
          placeholder="e.g. Men's Open"
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Format">
          <select
            className={inputClass}
            value={d.format}
            onChange={(e) => set({ format: e.target.value as MatchFormat })}
          >
            <option value="individual">Individual</option>
            <option value="team">Team</option>
          </select>
        </Field>
        {d.format === 'team' && (
          <Field label="Team size">
            <select
              className={inputClass}
              value={d.teamSize}
              onChange={(e) => set({ teamSize: Number(e.target.value) as TeamSize })}
            >
              <option value={5}>5 people</option>
              <option value={3}>3 people</option>
            </select>
          </Field>
        )}
      </div>
      {d.format === 'team' && (
        <p className="-mt-1 text-sm text-neutral-400">
          Positions: {teamPositions(d.teamSize).map(positionLabel).join(', ')}. Enter the teams on
          the Teams page.
        </p>
      )}
      <div className="grid grid-cols-3 gap-3">
        <Field label="Match minutes">
          <input
            className={inputClass}
            inputMode="decimal"
            value={d.matchMinutes}
            onChange={(e) => set({ matchMinutes: e.target.value })}
          />
        </Field>
        <Field label="Points to win">
          <input
            className={inputClass}
            inputMode="numeric"
            value={d.pointsToWin}
            onChange={(e) => set({ pointsToWin: e.target.value })}
          />
        </Field>
        <Field label="Hansoku per point">
          <input
            className={inputClass}
            inputMode="numeric"
            value={d.hansokuPerPoint}
            onChange={(e) => set({ hansokuPerPoint: e.target.value })}
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 items-end gap-3">
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5"
            checked={d.enchoEnabled}
            onChange={(e) => set({ enchoEnabled: e.target.checked })}
          />
          Encho allowed
        </label>
        <Field label="Encho minutes" hint="Blank = unlimited (first point wins)">
          <input
            className={inputClass}
            inputMode="decimal"
            disabled={!d.enchoEnabled}
            value={d.enchoMinutes}
            onChange={(e) => set({ enchoMinutes: e.target.value })}
          />
        </Field>
      </div>
      <ErrorText error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" tone="primary" disabled={save.pending || !d.name.trim()}>
          {submitLabel}
        </Button>
        {onDone && (
          <Button tone="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
