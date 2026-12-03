import {
  courtLetter,
  poolStandings,
  positionLabel,
  teamPositions,
  type AdminMatchDto,
  type CourtInfo,
  type DivisionDto,
  type TeamDto,
  type TeamRosterPreviewDto,
  type TeamRosterResultDto,
} from '@kendo/shared';
import { useMemo, useState } from 'react';
import { api } from './api.js';
import { Badge, Button, Card, Empty, ErrorText, Field, inputClass, useAction } from './ui.js';

const EXAMPLE = '1\tAna Reyes (1st Kyu)\tBen Cruz (1st Dan)\t…';

const memberText = (m: { name: string; rank: string | null } | null | undefined) =>
  m ? `${m.name}${m.rank ? ` (${m.rank})` : ''}` : '';

export function TeamsTab({
  divisions,
  teams,
  matches,
  courts,
}: {
  divisions: DivisionDto[];
  teams: TeamDto[];
  matches: AdminMatchDto[];
  courts: CourtInfo[];
}) {
  const teamDivisions = divisions.filter((d) => d.format === 'team');
  if (teamDivisions.length === 0) {
    return (
      <Empty>
        No team divisions yet. Add a division with <strong>Format: Team</strong> on the Divisions
        page first.
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {teamDivisions.map((d) => (
        <DivisionTeams
          key={d.id}
          division={d}
          teams={teams.filter((t) => t.divisionId === d.id)}
          matches={matches.filter((m) => m.divisionId === d.id && m.pool !== null)}
          courts={courts}
        />
      ))}
    </div>
  );
}

function DivisionTeams({
  division,
  teams,
  matches,
  courts,
}: {
  division: DivisionDto;
  teams: TeamDto[];
  matches: AdminMatchDto[];
  courts: CourtInfo[];
}) {
  const labels = teamPositions(division.teamSize).map(positionLabel);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(18rem,28rem)_1fr]">
        <RosterPaste division={division} labels={labels} />
        <Card title={`${division.name}: teams (${teams.length})`}>
          {teams.length === 0 ? (
            <Empty>No teams yet. Paste the roster to add them.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-neutral-400">
                  <tr>
                    <th className="py-1 pr-3">Team</th>
                    {labels.map((p) => (
                      <th key={p} className="pr-3">
                        {p}
                      </th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800">
                  {teams.map((t) => (
                    <TeamRow key={t.id} team={t} size={labels.length} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      {teams.length >= 3 && (
        <Pools division={division} teams={teams} matches={matches} courts={courts} />
      )}
    </div>
  );
}

/** Round-robin pools: create every pairing at once, and see the pool table. */
function Pools({
  division,
  teams,
  matches,
  courts,
}: {
  division: DivisionDto;
  teams: TeamDto[];
  matches: AdminMatchDto[];
  courts: CourtInfo[];
}) {
  const pools = useMemo(() => {
    const byName = new Map<string, AdminMatchDto[]>();
    for (const m of matches) {
      if (m.pool !== null) byName.set(m.pool, [...(byName.get(m.pool) ?? []), m]);
    }
    return [...byName.entries()];
  }, [matches]);
  return (
    <Card
      title={`${division.name}: pools`}
      subtitle="A pool plays every team against every other. Ranked by match points (win 2, hikiwake 1), then bout wins, then ippon. A pool match level on wins and ippon may end in hikiwake."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(18rem,28rem)_1fr]">
        <CreatePool
          key={pools.length}
          division={division}
          teams={teams}
          courts={courts}
          nextName={`Pool ${String.fromCharCode(65 + pools.length)}`}
        />
        <div className="flex flex-col gap-4">
          {pools.length === 0 ? (
            <Empty>No pools yet.</Empty>
          ) : (
            pools.map(([name, ms]) => (
              <PoolTable key={name} name={name} teams={teams} matches={ms} />
            ))
          )}
        </div>
      </div>
    </Card>
  );
}

export function PoolTable({
  name,
  teams,
  matches,
}: {
  name: string;
  teams: TeamDto[];
  matches: AdminMatchDto[];
}) {
  const ids = new Set(matches.flatMap((m) => [m.red?.teamId, m.white?.teamId]));
  const rows = poolStandings(
    teams.filter((t) => ids.has(t.id)),
    matches,
  );
  const done = matches.filter((m) => m.status === 'completed').length;
  return (
    <div>
      <p className="mb-1 flex items-center gap-2 font-semibold">
        {name}
        <span className="text-sm font-normal text-neutral-400">
          {done} of {matches.length} matches played
        </span>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-neutral-400">
            <tr>
              <th className="py-1 pr-3">#</th>
              <th className="pr-3">Team</th>
              <th className="pr-3" title="Played">
                P
              </th>
              <th className="pr-3" title="Won">
                W
              </th>
              <th className="pr-3" title="Hikiwake">
                D
              </th>
              <th className="pr-3" title="Lost">
                L
              </th>
              <th className="pr-3">Pts</th>
              <th className="pr-3">Bout wins</th>
              <th className="pr-3">Ippon</th>
            </tr>
          </thead>
          <tbody className="tabular divide-y divide-neutral-800">
            {rows.map((r) => (
              <tr key={r.teamId}>
                <td className="py-1.5 pr-3">{r.rank}</td>
                <td className="flex flex-wrap items-center gap-2 pr-3 font-semibold">
                  {r.name}
                  {r.level && r.played > 0 && (
                    <Badge tone="amber">Level: daihyosen or decision</Badge>
                  )}
                </td>
                <td className="pr-3">{r.played}</td>
                <td className="pr-3">{r.wins}</td>
                <td className="pr-3">{r.draws}</td>
                <td className="pr-3">{r.losses}</td>
                <td className="pr-3 font-semibold">{r.points}</td>
                <td className="pr-3">{r.boutWins}</td>
                <td className="pr-3">{r.ippon}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CreatePool({
  division,
  teams,
  courts,
  nextName,
}: {
  division: DivisionDto;
  teams: TeamDto[];
  courts: CourtInfo[];
  nextName: string;
}) {
  const [name, setName] = useState(nextName);
  const [picked, setPicked] = useState<number[]>([]);
  const [courtId, setCourtId] = useState<number | null>(null);
  const action = useAction();
  const n = picked.length;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-neutral-800 p-4">
      <Field label="Pool name">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm text-neutral-400">Teams (3 to 8)</legend>
        {teams.map((t) => (
          <label key={t.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={picked.includes(t.id)}
              onChange={(e) =>
                setPicked((p) => (e.target.checked ? [...p, t.id] : p.filter((x) => x !== t.id)))
              }
            />
            {t.name}
          </label>
        ))}
      </fieldset>
      <Field label="Court">
        <select
          className={inputClass}
          value={courtId ?? ''}
          onChange={(e) => setCourtId(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">Not assigned yet</option>
          {courts.map((c) => (
            <option key={c.id} value={c.id}>
              Court {courtLetter(c.number)}
              {c.name ? ` · ${c.name}` : ''}
            </option>
          ))}
        </select>
      </Field>
      <ErrorText error={action.error} />
      <Button
        tone="primary"
        disabled={action.pending || n < 3 || !name.trim()}
        onClick={async () => {
          const ok = await action.run(() =>
            api('POST', '/api/pools', { divisionId: division.id, name, teamIds: picked, courtId }),
          );
          if (ok) setPicked([]);
        }}
      >
        {n >= 3 ? `Create ${(n * (n - 1)) / 2} matches` : 'Choose at least 3 teams'}
      </Button>
    </div>
  );
}

function TeamRow({ team, size }: { team: TeamDto; size: number }) {
  const del = useAction();
  return (
    <tr className="align-top">
      <td className="py-2 pr-3 font-semibold whitespace-nowrap">{team.name}</td>
      {Array.from({ length: size }, (_, i) => {
        const m = team.members.find((x) => x.position === i);
        return (
          <td key={i} className="py-2 pr-3">
            {m ? (
              <>
                <span className="block">{m.name}</span>
                {m.rank && <span className="block text-xs text-neutral-400">{m.rank}</span>}
              </>
            ) : (
              <span className="text-neutral-500">empty</span>
            )}
          </td>
        );
      })}
      <td className="py-2 text-right">
        <ErrorText error={del.error} />
        <Button
          size="sm"
          tone="ghost"
          disabled={del.pending || team.matchCount > 0}
          title={team.matchCount > 0 ? 'Has matches' : `Delete ${team.name}`}
          onClick={() =>
            window.confirm(`Delete ${team.name}?`) &&
            del.run(() => api('DELETE', `/api/teams/${team.id}`))
          }
        >
          Delete
        </Button>
      </td>
    </tr>
  );
}

/** Paste rows copied from the roster sheet, preview them, then save. */
function RosterPaste({ division, labels }: { division: DivisionDto; labels: string[] }) {
  const [text, setText] = useState('');
  const [prefix, setPrefix] = useState('Team');
  const [preview, setPreview] = useState<TeamRosterPreviewDto | null>(null);
  const [result, setResult] = useState<TeamRosterResultDto | null>(null);
  const action = useAction();
  const body = { divisionId: division.id, text, numberPrefix: prefix };
  const reset = () => {
    setPreview(null);
    setResult(null);
  };

  return (
    <Card
      title="Paste team roster"
      subtitle={`Copy the rows from the roster sheet: Team, ${labels.join(', ')}. Pasting a team again replaces its roster.`}
    >
      <div className="flex flex-col gap-3">
        <Field
          label="Name for numbered teams"
          hint={`\u201c1\u201d becomes \u201c${prefix.trim() || 'Team'} 1\u201d`}
        >
          <input
            className={inputClass}
            value={prefix}
            onChange={(e) => {
              setPrefix(e.target.value);
              reset();
            }}
          />
        </Field>
        <textarea
          className={`${inputClass} min-h-32 py-2 font-mono text-sm`}
          aria-label="Roster rows"
          placeholder={`Team\t${labels.join('\t')}\n${EXAMPLE}`}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            reset();
          }}
        />
        <ErrorText error={action.error} />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={action.pending || !text.trim()}
            onClick={() =>
              action.run(async () =>
                setPreview(
                  await api<TeamRosterPreviewDto>('POST', '/api/teams/roster/preview', body),
                ),
              )
            }
          >
            Preview
          </Button>
          {preview && (
            <Button
              tone="primary"
              disabled={action.pending || preview.teams.length === 0}
              onClick={async () => {
                const ok = await action.run(async () =>
                  setResult(
                    await api<TeamRosterResultDto>('POST', '/api/teams/roster/commit', body),
                  ),
                );
                if (ok) {
                  setText('');
                  setPreview(null);
                }
              }}
            >
              Save {preview.teams.length} team{preview.teams.length === 1 ? '' : 's'}
            </Button>
          )}
        </div>

        {result && (
          <p
            role="status"
            className="rounded-lg bg-emerald-800/40 px-3 py-2 text-sm text-emerald-100"
          >
            Added {result.teamsCreated} team{result.teamsCreated === 1 ? '' : 's'}, updated{' '}
            {result.teamsUpdated}, registered {result.playersCreated} new player
            {result.playersCreated === 1 ? '' : 's'}.
          </p>
        )}

        {preview && (
          <div className="flex flex-col gap-2 text-sm">
            {preview.errors.map((e) => (
              <p key={e.line} className="text-amber-300">
                Line {e.line}: {e.message} (skipped)
              </p>
            ))}
            <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
              {preview.teams.map((t) => (
                <li key={t.line} className="px-3 py-2">
                  <p className="flex items-center gap-2 font-semibold">
                    {t.name}
                    <Badge tone={t.status === 'new' ? 'green' : 'sky'}>
                      {t.status === 'new' ? 'New' : 'Replaces roster'}
                    </Badge>
                  </p>
                  <p className="text-neutral-400">
                    {t.members
                      .map((m, i) => `${labels[i]}: ${memberText(m) || '(empty)'}`)
                      .join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
