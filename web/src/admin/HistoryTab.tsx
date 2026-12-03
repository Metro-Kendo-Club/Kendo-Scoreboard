import {
  courtLetter,
  formatScore,
  historyCsv,
  type DivisionDto,
  type MatchHistoryDto,
} from '@kendo/shared';
import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { downloadText, safeFileName } from './download.js';
import { MatchLogDialog, PlayerHistoryDialog, resultText, timeOfDay } from './HistoryDialogs.js';
import { Button, Card, Empty, ErrorText, inputBaseClass, useAction } from './ui.js';

type StatusFilter = 'all' | 'completed' | 'in_progress' | 'waiting';

/** Everything that has been played (or is waiting), with drill-down into players and matches. */
export function HistoryTab({
  divisions,
  version,
  tournamentId,
  tournamentName,
}: {
  divisions: DivisionDto[];
  version: number;
  /** A past tournament to show; omitted means the current one. */
  tournamentId?: number;
  /** Used to name the exported file. */
  tournamentName?: string;
}) {
  const [matches, setMatches] = useState<MatchHistoryDto[]>([]);
  const [divisionId, setDivisionId] = useState('');
  const [status, setStatus] = useState<StatusFilter>('completed');
  const [query, setQuery] = useState('');
  const [openMatch, setOpenMatch] = useState<number | null>(null);
  const [openPlayer, setOpenPlayer] = useState<number | null>(null);
  const load = useAction();
  const run = load.run;

  useEffect(() => {
    const url =
      tournamentId === undefined ? '/api/history' : `/api/history?tournament=${tournamentId}`;
    void run(async () => setMatches(await api<MatchHistoryDto[]>('GET', url)));
  }, [version, run, tournamentId]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (
      matches
        .filter((m) => !divisionId || String(m.divisionId) === divisionId)
        .filter((m) =>
          status === 'all'
            ? true
            : status === 'waiting'
              ? m.status === 'scheduled' || m.status === 'on_deck'
              : m.status === status,
        )
        .filter(
          (m) =>
            !q ||
            [m.red?.name, m.white?.name, m.red?.dojo, m.white?.dojo].some((s) =>
              s?.toLowerCase().includes(q),
            ),
        )
        // Most recent results first; unfinished matches in number order.
        .sort((a, b) =>
          a.completedAt !== null && b.completedAt !== null
            ? b.completedAt - a.completedAt
            : (a.matchNumber ?? 0) - (b.matchNumber ?? 0),
        )
    );
  }, [matches, divisionId, status, query]);

  const playerButton = (c: MatchHistoryDto['red'], red: boolean) => {
    if (!c) return <span className="text-neutral-500">TBD</span>;
    const playerId = c.playerId;
    // Teams have no player history; show the name only.
    if (playerId === null) {
      return <span className={`font-semibold ${red ? 'text-red-400' : ''}`}>{c.name}</span>;
    }
    return (
      <button
        type="button"
        className={`text-left font-semibold underline-offset-2 hover:underline ${red ? 'text-red-400' : ''}`}
        onClick={() => setOpenPlayer(playerId)}
        title={`History for ${c.name}`}
      >
        {c.name}
      </button>
    );
  };

  return (
    <Card
      title={`Match history (${shown.length})`}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            tone="primary"
            disabled={shown.length === 0}
            title="Download the matches shown below as a spreadsheet (CSV)"
            onClick={() =>
              downloadText(
                `${safeFileName(tournamentName ?? 'Kendo')} - match history.csv`,
                historyCsv(shown),
              )
            }
          >
            Export CSV
          </Button>
          <select
            className={`${inputBaseClass} min-h-9 text-sm`}
            aria-label="Filter by division"
            value={divisionId}
            onChange={(e) => setDivisionId(e.target.value)}
          >
            <option value="">All divisions</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            className={`${inputBaseClass} min-h-9 text-sm`}
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
          >
            <option value="completed">Finished</option>
            <option value="in_progress">On court now</option>
            <option value="waiting">Waiting</option>
            <option value="all">All matches</option>
          </select>
          <input
            className={`${inputBaseClass} min-h-9 text-sm`}
            placeholder="Search player or dojo"
            aria-label="Search player or dojo"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      }
    >
      <ErrorText error={load.error} />
      {shown.length === 0 ? (
        <Empty>No matches match these filters.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="text-neutral-400">
              <tr>
                <th className="py-2 pr-2">No.</th>
                <th className="pr-2">Division</th>
                <th className="pr-2">Red</th>
                <th className="pr-2">White</th>
                <th className="pr-2">Result</th>
                <th className="pr-2">Score</th>
                <th className="pr-2">Court</th>
                <th className="pr-2">Finished</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800">
              {shown.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 pr-2 font-mono">{m.matchNumber}</td>
                  <td className="pr-2">
                    {m.divisionName}
                    {m.roundLabel && (
                      <span className="block text-xs text-neutral-400">{m.roundLabel}</span>
                    )}
                  </td>
                  <td className="pr-2">{playerButton(m.red, true)}</td>
                  <td className="pr-2">{playerButton(m.white, false)}</td>
                  <td className="pr-2">{resultText(m)}</td>
                  <td className="pr-2 font-mono whitespace-nowrap">{formatScore(m.score)}</td>
                  <td className="pr-2">
                    {m.courtNumber !== null ? courtLetter(m.courtNumber) : '—'}
                  </td>
                  <td className="pr-2 font-mono">
                    {m.completedAt !== null ? timeOfDay(m.completedAt) : ''}
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      className="rounded-lg bg-neutral-700 px-3 py-1.5 font-semibold hover:bg-neutral-600"
                      onClick={() => setOpenMatch(m.id)}
                    >
                      Log
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {openPlayer !== null && (
        <PlayerHistoryDialog
          playerId={openPlayer}
          version={version}
          onClose={() => setOpenPlayer(null)}
          onOpenMatch={(id) => {
            setOpenPlayer(null);
            setOpenMatch(id);
          }}
        />
      )}
      {openMatch !== null && (
        <MatchLogDialog matchId={openMatch} version={version} onClose={() => setOpenMatch(null)} />
      )}
    </Card>
  );
}
