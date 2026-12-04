import {
  courtLetter,
  moveInOrder,
  type AdminMatchDto,
  type CompetitorInfo,
  type CourtBoardDto,
  type CourtInfo,
  type MatchSummary,
} from '@kendo/shared';
import { useState, type ReactNode } from 'react';
import { api } from './api.js';
import { ReturnToQueueForm } from './MatchEditor.js';
import { ChevronDownIcon, ChevronUpIcon, MonitorIcon, TabletIcon } from './icons.js';
import {
  Badge,
  Button,
  Card,
  ErrorText,
  inputBaseClass,
  LinkButton,
  StatTile,
  useAction,
  type BadgeTone,
} from './ui.js';

/** The live view of every court: what is on now and what is next. */
export function CourtsTab({
  board,
  courts,
  unassigned,
  matches,
}: {
  board: CourtBoardDto[];
  courts: CourtInfo[];
  unassigned: AdminMatchDto[];
  matches: AdminMatchDto[];
}) {
  const inUse = board.filter(
    (b) => b.current && b.current.progress !== 'completed' && b.current.progress !== 'not_loaded',
  ).length;
  const waiting = board.reduce((n, b) => n + b.queue.length, 0);
  const finished = matches.filter((m) => m.status === 'completed').length;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile
          label="Courts in use"
          value={`${inUse} / ${board.length}`}
          tone={inUse > 0 ? 'green' : 'neutral'}
        />
        <StatTile label="Waiting in queues" value={waiting} hint="Across all courts" />
        <StatTile
          label="Not on a court"
          value={unassigned.length}
          tone={unassigned.length > 0 ? 'amber' : 'neutral'}
          hint={unassigned.length > 0 ? 'Assign them below' : 'Every match is placed'}
        />
        <StatTile label="Finished" value={`${finished} / ${matches.length}`} hint="Matches" />
      </div>

      {unassigned.length > 0 && (
        <Card
          title={`Not on a court yet (${unassigned.length})`}
          subtitle="Pick a court for each match to add it to the end of that court's queue."
        >
          <ul className="grid gap-2 md:grid-cols-2">
            {unassigned.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center gap-3 rounded-xl bg-neutral-950/60 px-3 py-2.5 ring-1 ring-neutral-800"
              >
                <QueueText match={m} />
                <MoveSelect match={m} courts={courts} currentCourtId={null} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        {board.map((b) => (
          <CourtCard key={b.court.id} entry={b} courts={courts} />
        ))}
      </div>
    </div>
  );
}

function courtStatus(entry: CourtBoardDto): { label: string; tone: BadgeTone; pulse?: boolean } {
  const c = entry.current;
  if (!c || c.progress === 'not_loaded') return { label: 'Idle', tone: 'neutral' };
  switch (c.progress) {
    case 'ready':
      return { label: 'Ready to start', tone: 'sky' };
    case 'in_progress':
      return { label: 'In progress', tone: 'green', pulse: true };
    case 'decided':
      return { label: 'Result to confirm', tone: 'amber' };
    case 'completed':
      return entry.queue.length > 0
        ? { label: 'Ready for next match', tone: 'sky' }
        : { label: 'Finished', tone: 'neutral' };
  }
}

function CourtCard({ entry, courts }: { entry: CourtBoardDto; courts: CourtInfo[] }) {
  const reorder = useAction();
  const ids = entry.queue.map((m) => m.id);
  const move = (id: number, delta: number) =>
    reorder.run(() =>
      api('PUT', `/api/courts/${entry.court.id}/queue`, { matchIds: moveInOrder(ids, id, delta) }),
    );
  const n = entry.court.number;
  const status = courtStatus(entry);
  const current = entry.current;
  const [unloading, setUnloading] = useState(false);
  const unloadable = current !== null && current.progress !== 'completed';

  return (
    <section className="flex flex-col rounded-2xl border border-neutral-800 bg-neutral-900 shadow-sm shadow-black/20">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-800 px-5 py-4">
        <span className="flex size-11 items-center justify-center rounded-xl bg-neutral-800 text-xl font-bold text-white ring-1 ring-neutral-700">
          {courtLetter(n)}
        </span>
        <div className="min-w-0 grow">
          <h2 className="font-semibold text-white">Court {courtLetter(n)}</h2>
          <Badge tone={status.tone} pulse={status.pulse ?? false}>
            {status.label}
          </Badge>
        </div>
        <div className="flex gap-2">
          <LinkButton href={`/court/${n}/operator`} newTab icon={<TabletIcon className="size-4" />}>
            Operator
          </LinkButton>
          <LinkButton href={`/court/${n}/display`} newTab icon={<MonitorIcon className="size-4" />}>
            Display
          </LinkButton>
        </div>
      </div>

      {/* Now on court */}
      <div className="px-5 pt-4">
        <p className="mb-2 text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
          On court
        </p>
        {current ? (
          <div className="rounded-xl bg-neutral-950/60 p-3 ring-1 ring-neutral-800">
            <MatchMeta match={current.match} />
            <Matchup red={current.match.red} white={current.match.white} />
            {(current.progress === 'decided' || current.progress === 'completed') &&
              current.outcomeText && (
                <p
                  className={`mt-2 text-sm font-medium ${
                    current.progress === 'decided' ? 'text-amber-300' : 'text-neutral-300'
                  }`}
                >
                  {current.outcomeText}
                  {current.progress === 'decided' && ' · waiting for the operator to confirm'}
                </p>
              )}
            {unloadable &&
              (unloading ? (
                <div className="mt-3 flex flex-col gap-2">
                  <ReturnToQueueForm
                    matchId={current.match.id}
                    onDone={() => setUnloading(false)}
                  />
                  <div>
                    <Button size="sm" tone="ghost" onClick={() => setUnloading(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-3">
                  <Button size="sm" onClick={() => setUnloading(true)}>
                    Return to queue…
                  </Button>
                </div>
              ))}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-neutral-800 px-4 py-5 text-center text-sm text-neutral-500">
            No match on this court. The operator loads the next one from the queue.
          </p>
        )}
      </div>

      {/* Queue */}
      <div className="flex-1 px-5 pt-5 pb-5">
        <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
          Up next
          <span className="rounded-full bg-neutral-800 px-1.5 py-px text-neutral-300">
            {entry.queue.length}
          </span>
        </p>
        <ErrorText error={reorder.error} />
        {entry.queue.length === 0 ? (
          <p className="text-sm text-neutral-500">
            Queue is empty. Add matches from the Brackets or Matches page.
          </p>
        ) : (
          <ol className="flex flex-col gap-2">
            {entry.queue.map((m, i) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center gap-3 rounded-xl bg-neutral-950/60 px-3 py-2.5 ring-1 ring-neutral-800"
              >
                <div className="flex min-w-0 grow items-center gap-3">
                  <span
                    className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      i === 0 ? 'bg-sky-500/20 text-sky-200' : 'bg-neutral-800 text-neutral-400'
                    }`}
                    title={i === 0 ? 'Next up' : undefined}
                  >
                    {i + 1}
                  </span>
                  <QueueText match={m} />
                </div>
                <div className="flex items-center gap-1">
                  <IconButton
                    label="Move up"
                    disabled={reorder.pending || i === 0}
                    onClick={() => move(m.id, -1)}
                  >
                    <ChevronUpIcon className="size-4" />
                  </IconButton>
                  <IconButton
                    label="Move down"
                    disabled={reorder.pending || i === entry.queue.length - 1}
                    onClick={() => move(m.id, 1)}
                  >
                    <ChevronDownIcon className="size-4" />
                  </IconButton>
                  <MoveSelect match={m} courts={courts} currentCourtId={entry.court.id} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => unknown;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => void onClick()}
      className="flex size-9 items-center justify-center rounded-lg text-neutral-300 ring-1 ring-neutral-700 hover:bg-neutral-800 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function MoveSelect({
  match,
  courts,
  currentCourtId,
}: {
  match: MatchSummary;
  courts: CourtInfo[];
  currentCourtId: number | null;
}) {
  const assign = useAction();
  return (
    <>
      <select
        className={`${inputBaseClass} min-h-9 w-32 py-1 text-sm`}
        aria-label={`Move match ${match.matchNumber ?? ''} to court`}
        value=""
        disabled={assign.pending}
        onChange={(e) => {
          const v = e.target.value;
          void assign.run(() =>
            api('POST', `/api/matches/${match.id}/court`, {
              courtId: v === 'none' ? null : Number(v),
            }),
          );
        }}
      >
        <option value="" disabled>
          {currentCourtId === null ? 'Assign to court…' : 'Move…'}
        </option>
        {courts
          .filter((c) => c.id !== currentCourtId)
          .map((c) => (
            <option key={c.id} value={c.id}>
              Court {courtLetter(c.number)}
            </option>
          ))}
        {currentCourtId !== null && <option value="none">Take off this court</option>}
      </select>
      <ErrorText error={assign.error} />
    </>
  );
}

function MatchMeta({ match: m }: { match: MatchSummary }) {
  return (
    <p className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-400">
      {m.matchNumber !== null && (
        <span className="font-semibold text-neutral-300">Match {m.matchNumber}</span>
      )}
      {m.divisionName && <span>{m.divisionName}</span>}
      {m.roundLabel && <Badge>{m.roundLabel}</Badge>}
    </p>
  );
}

/** Red and white side by side, coloured like the court display. */
function Matchup({ red, white }: { red: CompetitorInfo | null; white: CompetitorInfo | null }) {
  const side = (c: CompetitorInfo | null, isRed: boolean) => (
    <div
      className={`min-w-0 rounded-lg border-l-4 px-3 py-2 ${
        isRed ? 'border-aka bg-aka/15' : 'border-neutral-200 bg-white/5'
      }`}
    >
      <p className={`font-semibold wrap-break-word ${c ? 'text-white' : 'text-neutral-500'}`}>
        {c?.name ?? 'TBD'}
      </p>
      <p className="text-xs wrap-break-word text-neutral-400">
        {c?.dojo || (isRed ? 'Red · aka' : 'White · shiro')}
      </p>
    </div>
  );
  return (
    <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_auto_1fr]">
      {side(red, true)}
      <span className="text-center text-xs font-semibold text-neutral-500">vs</span>
      {side(white, false)}
    </div>
  );
}

function QueueText({ match: m }: { match: MatchSummary }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="text-sm wrap-break-word">
        <span className="font-semibold text-red-300">{m.red?.name ?? 'TBD'}</span>
        <span className="text-neutral-500"> vs </span>
        <span className="font-semibold text-white">{m.white?.name ?? 'TBD'}</span>
      </p>
      <p className="text-xs wrap-break-word text-neutral-500">
        {m.matchNumber !== null && `Match ${m.matchNumber}`}
        {m.divisionName && ` · ${m.divisionName}`}
        {m.roundLabel && ` · ${m.roundLabel}`}
      </p>
    </div>
  );
}
