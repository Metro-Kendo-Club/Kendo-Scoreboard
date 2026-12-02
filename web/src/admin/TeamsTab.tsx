import {
  positionLabel,
  teamPositions,
  type DivisionDto,
  type TeamDto,
  type TeamRosterPreviewDto,
  type TeamRosterResultDto,
} from '@kendo/shared';
import { useState } from 'react';
import { api } from './api.js';
import { Badge, Button, Card, Empty, ErrorText, Field, inputClass, useAction } from './ui.js';

const EXAMPLE = '1\tAna Reyes (1st Kyu)\tBen Cruz (1st Dan)\t…';

const memberText = (m: { name: string; rank: string | null } | null | undefined) =>
  m ? `${m.name}${m.rank ? ` (${m.rank})` : ''}` : '';

export function TeamsTab({ divisions, teams }: { divisions: DivisionDto[]; teams: TeamDto[] }) {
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
        <DivisionTeams key={d.id} division={d} teams={teams.filter((t) => t.divisionId === d.id)} />
      ))}
    </div>
  );
}

function DivisionTeams({ division, teams }: { division: DivisionDto; teams: TeamDto[] }) {
  const labels = teamPositions(division.teamSize).map(positionLabel);
  return (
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
