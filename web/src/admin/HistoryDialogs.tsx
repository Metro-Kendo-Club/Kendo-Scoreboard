import {
  courtLetter,
  RESULT_LABELS,
  sideName,
  type MatchHistoryDto,
  type MatchLogDto,
  type PlayerHistoryDto,
} from '@kendo/shared';
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { MatchScore, TeamBouts } from './ScoreMarks.js';
import { Empty, ErrorText, Modal, useAction } from './ui.js';

export const timeOfDay = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function resultText(m: MatchHistoryDto): string {
  if (m.status === 'in_progress') return 'In progress';
  if (m.status !== 'completed') return m.status === 'on_deck' ? 'Next up' : 'Waiting';
  const w = m.winnerSide ? (m[m.winnerSide]?.name ?? sideName(m.winnerSide)) : '?';
  return `${w} won${m.resultType ? ` · ${RESULT_LABELS[m.resultType]}` : ''}`;
}

/** Fetch data for a dialog; refetches when `version` changes (live updates). */
function useFetched<T>(url: string, version: number) {
  const [data, setData] = useState<T | null>(null);
  const load = useAction();
  const run = load.run;
  useEffect(() => {
    void run(async () => setData(await api<T>('GET', url)));
  }, [url, version, run]);
  return { data, error: load.error };
}

/** Every recorded action in a match, oldest first. */
export function MatchLogDialog({
  matchId,
  version,
  onClose,
}: {
  matchId: number;
  version: number;
  onClose: () => void;
}) {
  const { data, error } = useFetched<MatchLogDto>(`/api/matches/${matchId}/log`, version);
  const m = data?.match;
  return (
    <Modal title={m ? `Match ${m.matchNumber ?? ''} history` : 'Match history'} onClose={onClose}>
      <ErrorText error={error} />
      {m && (
        <div className="text-sm">
          <p className="text-neutral-400">
            {m.divisionName}
            {m.roundLabel && ` · ${m.roundLabel}`}
            {m.courtNumber !== null && ` · Court ${courtLetter(m.courtNumber)}`}
          </p>
          <p className="text-lg">
            <span className="font-semibold text-red-400">{m.red?.name ?? 'TBD'}</span>
            <span className="text-neutral-500"> vs </span>
            <span className="font-semibold">{m.white?.name ?? 'TBD'}</span>
          </p>
          <p>
            {resultText(m)}
            {m.score && (
              <span className="ml-2 text-neutral-300">
                <MatchScore match={m} />
              </span>
            )}
          </p>
          {m.shimpan && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-neutral-400">
              <dt>Shushin</dt>
              <dd className="text-neutral-200">{m.shimpan.shushin?.name ?? '—'}</dd>
              {/* One fukushin per line: names written "Last, First" already hold a comma. */}
              <dt>Fukushin</dt>
              <dd className="text-neutral-200">
                <div>{m.shimpan.fukushin[0]?.name ?? '—'}</div>
                <div>{m.shimpan.fukushin[1]?.name ?? '—'}</div>
              </dd>
            </dl>
          )}
        </div>
      )}
      {m?.team && (
        <div className="rounded-lg border border-neutral-800 px-3 py-1">
          <TeamBouts team={m.team} />
        </div>
      )}
      {data &&
        (data.events.length === 0 ? (
          <Empty>Nothing has happened in this match yet.</Empty>
        ) : (
          <ol className="max-h-[60vh] divide-y divide-neutral-800 overflow-y-auto rounded-lg border border-neutral-800">
            {data.events.map((e) => (
              <li
                key={e.seq}
                className={`flex gap-3 px-3 py-1.5 text-sm ${e.undone || e.correction === 'removed' ? 'opacity-50' : ''}`}
              >
                <span className="shrink-0 font-mono text-neutral-500">{timeOfDay(e.at)}</span>
                <span
                  className={`flex-1 ${e.undone || e.correction === 'removed' ? 'line-through' : ''}`}
                >
                  {e.text}
                  {e.derived && <span className="ml-1 text-xs text-neutral-400">(automatic)</span>}
                </span>
                {e.undone && <span className="shrink-0 text-xs text-amber-300">undone</span>}
                {e.correction === 'removed' && (
                  <span className="shrink-0 text-xs text-red-300">removed by admin</span>
                )}
                {e.correction === 'added' && (
                  <span className="shrink-0 text-xs text-emerald-300">added by admin</span>
                )}
              </li>
            ))}
          </ol>
        ))}
    </Modal>
  );
}

/** A player's matches, wins and losses. */
export function PlayerHistoryDialog({
  playerId,
  version,
  onClose,
  onOpenMatch,
}: {
  playerId: number;
  version: number;
  onClose: () => void;
  onOpenMatch: (matchId: number) => void;
}) {
  const { data, error } = useFetched<PlayerHistoryDto>(`/api/players/${playerId}/history`, version);
  return (
    <Modal title={data ? data.player.name : 'Player history'} onClose={onClose}>
      <ErrorText error={error} />
      {data && (
        <>
          <p className="text-sm text-neutral-400">
            {data.player.dojo}
            {data.player.rank && ` · ${data.player.rank}`} · {data.wins} won · {data.losses} lost
          </p>
          {data.matches.length === 0 ? (
            <Empty>No matches yet.</Empty>
          ) : (
            <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
              {data.matches.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => onOpenMatch(m.id)}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-neutral-800"
                  >
                    <span className="w-10 shrink-0 font-mono text-neutral-500">
                      #{m.matchNumber}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block wrap-break-word">
                        vs {m.opponent?.name ?? 'TBD'}
                        <span className="ml-2 text-xs text-neutral-400">
                          as {m.side === 'red' ? 'Red' : 'White'}
                        </span>
                      </span>
                      <span className="block text-xs wrap-break-word text-neutral-400">
                        {m.divisionName}
                        {m.roundLabel && ` · ${m.roundLabel}`}
                        {m.score && (
                          <>
                            {' · '}
                            <MatchScore match={m} />
                          </>
                        )}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold ${
                        m.won === true
                          ? 'bg-emerald-700/50 text-emerald-100'
                          : m.won === false
                            ? 'bg-red-800/50 text-red-100'
                            : 'bg-neutral-700 text-neutral-200'
                      }`}
                    >
                      {m.won === true
                        ? 'Won'
                        : m.won === false
                          ? 'Lost'
                          : m.status === 'in_progress'
                            ? 'Playing'
                            : 'Waiting'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}
