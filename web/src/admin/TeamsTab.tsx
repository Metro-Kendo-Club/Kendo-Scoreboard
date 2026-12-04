import {
  positionLabel,
  teamPositions,
  type DivisionDto,
  type PlayerDto,
  type TeamDto,
  type TeamRosterPreviewDto,
  type TeamRosterResultDto,
} from '@kendo/shared';
import { useState } from 'react';
import { api } from './api.js';
import { downloadText, safeFileName } from './download.js';
import { TeamBuilder } from './TeamBuilder.js';
import { Badge, Button, Card, Empty, ErrorText, Field, inputClass, useAction } from './ui.js';

const EXAMPLE = '1\tAna Reyes (1st Kyu)\tBen Cruz (1st Dan)\t…';

/** Byte-order mark, so Excel opens the template's names as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

/** An example row for the CSV template: "Team 1,Player 1 (1st Dan),…". */
const templateRow = (size: number) =>
  ['Team 1', ...Array.from({ length: size }, (_, i) => `Player ${i + 1} (1st Dan)`)].join(',');

const memberText = (m: { name: string; rank: string | null } | null | undefined) =>
  m ? `${m.name}${m.rank ? ` (${m.rank})` : ''}` : '';

export function TeamsTab({
  divisions,
  players,
  teams,
}: {
  divisions: DivisionDto[];
  players: PlayerDto[];
  teams: TeamDto[];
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
          players={players}
          teams={teams.filter((t) => t.divisionId === d.id)}
        />
      ))}
    </div>
  );
}

function DivisionTeams({
  division,
  players,
  teams,
}: {
  division: DivisionDto;
  players: PlayerDto[];
  teams: TeamDto[];
}) {
  const labels = teamPositions(division.teamSize).map(positionLabel);
  const [editingId, setEditingId] = useState<number | null>(null);
  const editing = teams.find((t) => t.id === editingId) ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(18rem,28rem)_1fr]">
        <div className="flex flex-col gap-4">
          <TeamBuilder
            key={editing?.id ?? 'new'}
            division={division}
            labels={labels}
            players={players}
            teams={teams}
            editing={editing}
            onDone={() => setEditingId(null)}
          />
          <RosterPaste division={division} labels={labels} />
        </div>
        <Card
          title={
            <span className="flex items-center gap-2">
              Teams
              <Badge>{teams.length}</Badge>
            </span>
          }
          subtitle={`${division.name} · ${labels.length}-person teams`}
        >
          {teams.length === 0 ? (
            <Empty>No teams yet. Add one, or import rosters from a CSV file.</Empty>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {teams.map((t) => (
                <TeamCard
                  key={t.id}
                  team={t}
                  labels={labels}
                  editing={t.id === editingId}
                  onEdit={() => {
                    setEditingId(t.id);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                />
              ))}
            </div>
          )}
        </Card>
      </div>
      <p className="text-sm text-neutral-400">
        Round-robin pools for {division.name} are made on the{' '}
        <a href="#brackets" className="font-semibold text-emerald-300 hover:underline">
          Brackets page
        </a>
        , next to the knockout bracket.
      </p>
    </div>
  );
}

/** One team: its name, how far it has got, and its line-up from senpo to taisho. */
function TeamCard({
  team,
  labels,
  editing,
  onEdit,
}: {
  team: TeamDto;
  labels: string[];
  editing: boolean;
  onEdit: () => void;
}) {
  const del = useAction();
  const filled = team.members.length;
  return (
    <article
      className={`flex flex-col rounded-xl border bg-neutral-950/40 ${
        editing ? 'border-emerald-500/60 ring-1 ring-emerald-500/30' : 'border-neutral-800'
      }`}
    >
      <header className="flex flex-col gap-1 border-b border-neutral-800 py-2 pr-2 pl-4">
        <h3 className="pr-2 font-semibold wrap-break-word text-white">{team.name}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5 empty:hidden">
            {editing && <Badge tone="green">Editing</Badge>}
            {filled < labels.length && (
              <Badge tone="amber">
                {filled} of {labels.length} players
              </Badge>
            )}
            {team.matchCount > 0 && (
              <Badge tone="sky">
                {team.finishedCount} of {team.matchCount} matches played
              </Badge>
            )}
          </div>
          <div className="ml-auto flex shrink-0 gap-1">
            <Button size="sm" tone="ghost" disabled={editing} onClick={onEdit}>
              Edit
            </Button>
            <Button
              size="sm"
              tone="ghost"
              disabled={del.pending || team.matchCount > 0}
              title={team.matchCount > 0 ? `${team.name} is in a match` : `Delete ${team.name}`}
              onClick={() =>
                window.confirm(`Delete ${team.name}?`) &&
                del.run(() => api('DELETE', `/api/teams/${team.id}`))
              }
            >
              Delete
            </Button>
          </div>
        </div>
      </header>
      <ol className="flex flex-col gap-0.5 px-4 py-2.5 text-sm">
        {labels.map((label, i) => {
          const m = team.members.find((x) => x.position === i);
          return (
            <li key={label} className="flex items-baseline gap-3 py-0.5">
              <span className="w-16 shrink-0 text-xs font-medium tracking-wide text-neutral-500 uppercase">
                {label}
              </span>
              {m ? (
                <span className="min-w-0 flex-1 wrap-break-word">
                  {m.name}
                  {m.rank && <span className="ml-1.5 text-xs text-neutral-400">{m.rank}</span>}
                </span>
              ) : (
                <span className="text-neutral-600 italic">Empty</span>
              )}
            </li>
          );
        })}
      </ol>
      {del.error && (
        <div className="px-4 pb-3">
          <ErrorText error={del.error} />
        </div>
      )}
    </article>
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
      title="Import many teams (CSV)"
      subtitle={`One team per row: Team, ${labels.join(', ')}, each player as \u201cName (Rank)\u201d. Or one player per row under a header of Team, Position, Name, Dojo, Rank (dojo and rank optional; position as ${labels[0]} or 1). Choose a CSV file or paste rows from a spreadsheet. A team already listed gets its roster replaced; new player names are registered.`}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            aria-label="Choose CSV file"
            className="min-w-0 flex-1 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-neutral-700 file:px-3 file:py-2 file:text-white"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setText(await file.text());
              reset();
              e.target.value = '';
            }}
          />
          <Button
            size="sm"
            tone="ghost"
            onClick={() =>
              downloadText(
                `${safeFileName(division.name)} - team roster template.csv`,
                `${BOM}Team,${labels.join(',')}\r\n${templateRow(labels.length)}\r\n`,
              )
            }
          >
            Download template
          </Button>
        </div>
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
                      .map(
                        (m, i) =>
                          `${labels[i]}: ${memberText(m) || '(empty)'}${m?.dojo ? `, ${m.dojo}` : ''}`,
                      )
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
