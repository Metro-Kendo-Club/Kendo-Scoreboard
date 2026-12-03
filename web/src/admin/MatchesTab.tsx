import {
  courtLetter,
  RESULT_LABELS,
  sideName,
  type AdminMatchDto,
  type CourtInfo,
  type DivisionDto,
  type EnchoOverride,
  type PlayerDto,
  type TeamDto,
} from '@kendo/shared';
import { useMemo, useState } from 'react';
import { MatchEditor } from './MatchEditor.js';
import { api } from './api.js';
import { Button, Card, Empty, ErrorText, Field, inputClass, minutesToMs, useAction } from './ui.js';

const STATUS_LABELS: Record<AdminMatchDto['status'], string> = {
  scheduled: 'Waiting',
  on_deck: 'Next up',
  in_progress: 'On court',
  completed: 'Done',
};

export function MatchesTab({
  matches,
  players,
  teams,
  divisions,
  courts,
}: {
  matches: AdminMatchDto[];
  players: PlayerDto[];
  teams: TeamDto[];
  divisions: DivisionDto[];
  courts: CourtInfo[];
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(18rem,24rem)_1fr]">
      <Card title="Create match">
        <CreateMatchForm
          players={players}
          teams={teams}
          divisions={divisions}
          courts={courts}
          matches={matches}
        />
      </Card>
      <Card title={`Matches (${matches.length})`}>
        {matches.length === 0 ? (
          <Empty>No matches yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left">
              <thead className="text-sm text-neutral-400">
                <tr>
                  <th className="py-2 pr-2">No.</th>
                  <th className="pr-2">Division</th>
                  <th className="pr-2">Red</th>
                  <th className="pr-2">White</th>
                  <th className="pr-2">Court</th>
                  <th className="pr-2">Status</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800">
                {matches.map((m) => (
                  <MatchRow key={m.id} match={m} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function MatchRow({ match: m }: { match: AdminMatchDto }) {
  const del = useAction();
  const [editing, setEditing] = useState(false);
  const waiting = m.status === 'scheduled' || m.status === 'on_deck';
  const winner = m.winnerSide ? m[m.winnerSide] : null;
  return (
    <tr>
      <td className="py-2 pr-2 font-mono">{m.matchNumber}</td>
      <td className="pr-2">
        {m.divisionName}
        {m.roundLabel && <span className="block text-xs text-neutral-400">{m.roundLabel}</span>}
      </td>
      <td className="pr-2 text-red-400">{sideText(m, 'red')}</td>
      <td className="pr-2">{sideText(m, 'white')}</td>
      <td className="pr-2">{m.courtNumber !== null ? courtLetter(m.courtNumber) : '—'}</td>
      <td className="pr-2 text-sm">
        {m.status === 'completed' && m.winnerSide && m.resultType
          ? `${winner?.name ?? sideName(m.winnerSide)} won · ${RESULT_LABELS[m.resultType]}`
          : m.status === 'completed' && m.resultType === 'hikiwake'
            ? 'Hikiwake (draw)'
            : STATUS_LABELS[m.status]}
      </td>
      <td className="text-right whitespace-nowrap">
        <Button size="sm" onClick={() => setEditing(true)}>
          Edit
        </Button>
        {editing && <MatchEditor match={m} onClose={() => setEditing(false)} />}
        {waiting && m.bracketId === null && (
          <Button
            size="sm"
            tone="ghost"
            disabled={del.pending}
            title={`Delete match ${m.matchNumber}`}
            onClick={() =>
              window.confirm(`Delete match ${m.matchNumber}?`) &&
              del.run(() => api('DELETE', `/api/matches/${m.id}`))
            }
          >
            Delete
          </Button>
        )}
        <ErrorText error={del.error} />
      </td>
    </tr>
  );
}

/** A side's competitor, or which match's winner will fill it. */
function sideText(m: AdminMatchDto, side: 'red' | 'white') {
  const from = m.from[side];
  return (
    m[side]?.name ??
    (from ? `${from.loser ? 'Loser' : 'Winner'} of #${from.matchNumber ?? from.id}` : 'TBD')
  );
}

type EnchoChoice = 'division' | 'off' | 'on';

function CreateMatchForm({
  players,
  teams,
  divisions,
  courts,
  matches,
}: {
  players: PlayerDto[];
  teams: TeamDto[];
  divisions: DivisionDto[];
  courts: CourtInfo[];
  matches: AdminMatchDto[];
}) {
  const [divisionId, setDivisionId] = useState('');
  const [redId, setRedId] = useState('');
  const [whiteId, setWhiteId] = useState('');
  const [courtId, setCourtId] = useState('');
  const [label, setLabel] = useState('');
  const [encho, setEncho] = useState<EnchoChoice>('division');
  const [enchoMinutes, setEnchoMinutes] = useState('1');
  const create = useAction();

  // Default to the only division, a common case for small events.
  const onlyDivision = divisions.length === 1 ? divisions[0] : undefined;
  const effectiveDivision = divisionId || (onlyDivision ? String(onlyDivision.id) : '');
  const division = divisions.find((d) => String(d.id) === effectiveDivision);
  const team = division?.format === 'team';
  const sorted = useMemo(
    () => [...players].sort((a, b) => a.name.localeCompare(b.name)),
    [players],
  );
  // Values: a team or player id, or "m<id>" for the winner of an earlier match.
  const options: { value: string; label: string }[] = team
    ? teams
        .filter((t) => t.divisionId === division?.id)
        .map((t) => ({ value: String(t.id), label: t.name }))
    : sorted.map((p) => ({
        value: String(p.id),
        label: p.dojo ? `${p.name} — ${p.dojo}` : p.name,
      }));
  // Earlier knockout matches in this division whose winner or loser has nowhere to go yet.
  const earlier = matches.filter(
    (m) => m.divisionId === division?.id && m.bracketId === null && m.pool === null,
  );
  const feederOption = (m: AdminMatchDto, kind: 'Winner' | 'Loser') => ({
    value: `${kind === 'Winner' ? 'w' : 'l'}${m.id}`,
    label: `${kind} of #${m.matchNumber ?? m.id}${m.roundLabel ? ` (${m.roundLabel})` : ''}`,
  });
  const winners = earlier
    .filter((m) => m.nextMatchId === null)
    .map((m) => feederOption(m, 'Winner'));
  const losers = earlier
    .filter((m) => m.loserNextMatchId === null)
    .map((m) => feederOption(m, 'Loser'));
  const sideOf = (prefix: 'red' | 'white', value: string) =>
    value.startsWith('w')
      ? { [`${prefix}FromMatchId`]: Number(value.slice(1)) }
      : value.startsWith('l')
        ? { [`${prefix}LoserOfMatchId`]: Number(value.slice(1)) }
        : team
          ? { [`${prefix}TeamId`]: Number(value) }
          : { [`${prefix}PlayerId`]: Number(value) };

  if (divisions.length === 0) return <Empty>Add a division first.</Empty>;

  const enchoOverride = (): EnchoOverride | null =>
    encho === 'division'
      ? null
      : encho === 'off'
        ? { enchoEnabled: false, enchoTimeMs: null }
        : {
            enchoEnabled: true,
            enchoTimeMs: enchoMinutes.trim() ? minutesToMs(Number(enchoMinutes)) : null,
          };

  const choose = (value: string, set: (v: string) => void, other: string) => (
    <select className={inputClass} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{team ? 'Choose team…' : 'Choose player…'}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.value === other}>
          {o.label}
        </option>
      ))}
      {[
        { group: 'Winner of an earlier match', list: winners },
        { group: 'Loser of an earlier match (e.g. for 3rd place)', list: losers },
      ].map(
        ({ group, list }) =>
          list.length > 0 && (
            <optgroup key={group} label={group}>
              {list.map((o) => (
                <option key={o.value} value={o.value} disabled={o.value === other}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ),
      )}
    </select>
  );

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const sides = { ...sideOf('red', redId), ...sideOf('white', whiteId) };
        const ok = await create.run(() =>
          api('POST', '/api/matches', {
            divisionId: Number(effectiveDivision),
            ...sides,
            courtId: courtId ? Number(courtId) : null,
            label,
            encho: enchoOverride(),
          }),
        );
        if (ok) {
          setRedId('');
          setWhiteId('');
        }
      }}
    >
      <Field label="Division">
        <select
          className={inputClass}
          value={effectiveDivision}
          onChange={(e) => {
            setDivisionId(e.target.value);
            setRedId('');
            setWhiteId('');
          }}
        >
          <option value="">Choose…</option>
          {divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.format === 'team' ? ' (team)' : ''}
            </option>
          ))}
        </select>
      </Field>
      {division && options.length < 2 && (
        <Empty>
          {team
            ? 'This team division needs at least two teams. Paste the roster on the Teams page.'
            : 'Add at least two players first.'}
        </Empty>
      )}
      <Field label="Red (aka)">{choose(redId, setRedId, whiteId)}</Field>
      <Field label="White (shiro)">{choose(whiteId, setWhiteId, redId)}</Field>
      <Field label="Stage (optional)" hint="Shown on the screens, e.g. Semifinal A or Final">
        <input
          className={inputClass}
          value={label}
          placeholder="e.g. Elimination pool 1"
          onChange={(e) => setLabel(e.target.value)}
        />
      </Field>
      <div className="grid grid-cols-2 items-start gap-3">
        <Field label="Encho">
          <select
            className={inputClass}
            value={encho}
            onChange={(e) => setEncho(e.target.value as EnchoChoice)}
          >
            <option value="division">Division rules</option>
            <option value="off">No encho</option>
            <option value="on">Encho</option>
          </select>
        </Field>
        {encho === 'on' && (
          <Field label="Encho minutes" hint="Blank = unlimited">
            <input
              className={inputClass}
              inputMode="decimal"
              value={enchoMinutes}
              onChange={(e) => setEnchoMinutes(e.target.value)}
            />
          </Field>
        )}
      </div>
      <Field label="Court" hint="Added to the end of that court's queue">
        <select className={inputClass} value={courtId} onChange={(e) => setCourtId(e.target.value)}>
          <option value="">Not assigned yet</option>
          {courts.map((c) => (
            <option key={c.id} value={c.id}>
              Court {courtLetter(c.number)}
            </option>
          ))}
        </select>
      </Field>
      <ErrorText error={create.error} />
      <Button
        type="submit"
        tone="primary"
        disabled={create.pending || !effectiveDivision || !redId || !whiteId}
      >
        Create match
      </Button>
    </form>
  );
}
