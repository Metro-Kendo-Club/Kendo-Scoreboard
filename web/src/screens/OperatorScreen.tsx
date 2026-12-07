import {
  courtLetter,
  TECHNIQUES,
  formatClock,
  matchView,
  positionLabel,
  RETURN_TO_QUEUE_REASONS,
  sideName,
  teamPositions,
  type Lineup,
  type Ack,
  type DeclarableResultType,
  toShimpanIds,
  type MatchSummary,
  type MatchView,
  type PlayerDto,
  type Shimpan,
  type ShimpanIds,
  type OperatorCommandInput,
  type Side,
  type SideView,
  type TeamView,
} from '@kendo/shared';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConnectionBadge } from '../components/ConnectionBadge.js';
import { matchCompetitors, ShimpanFields } from '../components/ShimpanFields.js';
import { useSideOrder, type SideOrder } from '../components/SideOrder.js';
import type { CourtConnection } from '../realtime/court-connection.js';
import { useCourt, useServerNow } from '../realtime/hooks.js';

const TECHNIQUE_LABELS = { men: 'Men', kote: 'Kote', do: 'Do', tsuki: 'Tsuki' } as const;
type Dialog = null | 'complete' | 'declare' | 'setTime' | 'daihyosen' | 'unload' | 'shimpan';

export function OperatorScreen({ courtNumber }: { courtNumber: number }) {
  const { view, connection } = useCourt(courtNumber, 'operator');
  const now = useServerNow(view.clockOffsetMs, 200);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const { order, swap } = useSideOrder('operator', false);

  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 5_000);
    return () => clearTimeout(id);
  }, [error]);

  /** Send one request at a time so a double tap cannot score twice. */
  const run = useCallback(
    async (fn: (c: CourtConnection) => Promise<Ack>): Promise<boolean> => {
      if (pending) return false;
      setPending(true);
      try {
        const res = await fn(connection);
        if (!res.ok) setError(res.error.message);
        return res.ok;
      } finally {
        setPending(false);
      }
    },
    [connection, pending],
  );
  const send = (cmd: OperatorCommandInput) => run((c) => c.command(cmd));

  const snapshot = view.snapshot;
  const match = snapshot ? matchView(snapshot, now) : null;
  const online = view.status === 'connected';
  const disabled = pending || !online;

  return (
    <div className="flex min-h-full flex-col bg-neutral-950 text-neutral-50">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800 px-4 py-3">
        <div className="flex items-baseline gap-4">
          <h1 className="text-2xl font-bold">Court {courtLetter(courtNumber)}</h1>
          {match && (
            <span className="text-lg text-neutral-400">
              {match.match.matchNumber !== null && `Match ${match.match.matchNumber}`}
              {match.match.divisionName && ` · ${match.match.divisionName}`}
              {match.match.roundLabel && ` · ${match.match.roundLabel}`}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          {match && !match.completed && (
            <>
              <button
                type="button"
                onClick={swap}
                className="rounded-lg bg-neutral-800 px-4 py-2 font-semibold active:scale-[0.97]"
              >
                ⇄ Swap sides
              </button>
              <HoldButton disabled={disabled} onHold={() => setDialog('unload')}>
                Return to queue…
              </HoldButton>
            </>
          )}
          <ConnectionBadge status={view.status} />
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="bg-red-700 px-4 py-3 text-lg font-semibold"
          onClick={() => setError(null)}
        >
          {error}
        </div>
      )}

      {snapshot?.current && !view.fatalError && (
        <ShimpanStrip
          shimpan={snapshot.current.match.shimpan ?? null}
          disabled={disabled}
          onEdit={() => setDialog('shimpan')}
        />
      )}

      {view.fatalError ? (
        <p className="p-8 text-xl text-amber-300">{view.fatalError}</p>
      ) : !snapshot ? (
        <p className="p-8 text-xl text-neutral-400">Connecting to the server…</p>
      ) : match && !match.completed ? (
        <Scoring
          view={match}
          order={order}
          disabled={disabled}
          send={send}
          openDialog={setDialog}
        />
      ) : (
        <QueuePanel
          finished={match}
          queue={snapshot.queue}
          disabled={disabled}
          onLoad={(id) => void run((c) => c.loadMatch(id))}
          onRemove={(id) => run((c) => c.dequeueMatch(id))}
        />
      )}

      {match && dialog === 'complete' && (
        <ConfirmDialog
          title={match.team ? 'Finish this team match?' : 'Finish this match?'}
          body={match.outcomeText ?? ''}
          confirmLabel="Confirm result"
          disabled={disabled}
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            if (await send({ type: 'completeMatch' })) setDialog(null);
          }}
        />
      )}
      {match && dialog === 'declare' && (
        <DeclareDialog
          view={match}
          disabled={disabled}
          onCancel={() => setDialog(null)}
          onConfirm={async (side, resultType, reason) => {
            if (await send({ type: 'declareWinner', side, resultType, reason })) setDialog(null);
          }}
        />
      )}
      {match?.team && dialog === 'daihyosen' && (
        <DaihyosenDialog
          view={match}
          team={match.team}
          disabled={disabled}
          onCancel={() => setDialog(null)}
          onConfirm={async (red, white) => {
            if (await send({ type: 'startDaihyosen', red, white })) setDialog(null);
          }}
        />
      )}
      {match && dialog === 'unload' && (
        <ReturnToQueueDialog
          disabled={disabled}
          onCancel={() => setDialog(null)}
          onConfirm={async (reason) => {
            if (await send({ type: 'returnToQueue', reason })) setDialog(null);
          }}
        />
      )}
      {snapshot?.current && dialog === 'shimpan' && (
        <ShimpanDialog
          courtNumber={courtNumber}
          match={snapshot.current.match}
          disabled={disabled}
          onCancel={() => setDialog(null)}
          onConfirm={async (shimpan) => {
            if (await send({ type: 'setShimpan', shimpan })) setDialog(null);
          }}
        />
      )}
      {match && dialog === 'setTime' && (
        <SetTimeDialog
          view={match}
          disabled={disabled}
          onCancel={() => setDialog(null)}
          onConfirm={async (ms) => {
            if (await send({ type: 'setTime', ms })) setDialog(null);
          }}
        />
      )}
    </div>
  );
}

interface ScoringProps {
  view: MatchView;
  /** Only this tablet's layout; the scoring buttons still send red or white. */
  order: SideOrder;
  disabled: boolean;
  send: (cmd: OperatorCommandInput) => Promise<boolean>;
  openDialog: (d: Dialog) => void;
}

function Scoring({ view, order, disabled, send, openDialog }: ScoringProps) {
  const [left, right] = order;
  return (
    <main className="flex flex-1 flex-col gap-3 p-3">
      {view.team && <LineupStrip view={view} team={view.team} order={order} />}
      <div className="grid flex-1 gap-3 md:grid-cols-[1fr_minmax(16rem,22rem)_1fr]">
        <SideControls side={view[left]} view={view} disabled={disabled} send={send} />
        <section className="flex flex-col items-stretch gap-3 rounded-2xl bg-neutral-900 p-3">
          {view.team && (
            <div className="rounded-lg bg-neutral-800 py-1 text-center text-xl font-black">
              {view.team.current.label}
            </div>
          )}
          {view.phase === 'encho' && !view.team?.current.label.startsWith('Daihyosen') && (
            <div className="rounded-lg bg-amber-400 py-1 text-center text-xl font-black text-black">
              ENCHO
            </div>
          )}
          <div
            className={`font-clock tabular text-center text-7xl font-bold ${
              view.timeExpired ? 'text-red-500' : view.timerRunning ? 'text-emerald-400' : ''
            }`}
          >
            {view.timerMode === 'up' ? '+' : ''}
            {view.timerText}
          </div>
          {view.timerRunning ? (
            <BigButton tone="stop" disabled={disabled} onClick={() => send({ type: 'stopTimer' })}>
              Stop
            </BigButton>
          ) : (
            <BigButton
              tone="go"
              disabled={disabled || !view.canStartTimer}
              onClick={() => send({ type: 'startTimer' })}
            >
              Start
            </BigButton>
          )}
          <div className="grid grid-cols-4 gap-2">
            {[-10, -1, 1, 10].map((s) => (
              <SmallButton
                key={s}
                disabled={disabled || view.completed}
                onClick={() => send({ type: 'adjustTime', deltaMs: s * 1000 })}
              >
                {s > 0 ? `+${s}` : s}s
              </SmallButton>
            ))}
          </div>
          <SmallButton disabled={disabled} onClick={() => openDialog('setTime')}>
            Set time…
          </SmallButton>
          <div className="mt-auto flex flex-col gap-2">
            {(view.team?.boutResultText ?? view.outcomeText) && (
              <p className="rounded-lg bg-amber-400/15 p-2 text-center font-semibold text-amber-300">
                {view.team?.boutResultText ?? view.outcomeText}
              </p>
            )}
            {view.canStartEncho && (
              <BigButton
                tone="warn"
                disabled={disabled}
                onClick={() => send({ type: 'startEncho' })}
              >
                {view.phase === 'encho' ? 'Encho: another set' : 'Start encho'}
              </BigButton>
            )}
            {view.team ? (
              <TeamActions
                view={view}
                team={view.team}
                disabled={disabled}
                send={send}
                openDialog={openDialog}
              />
            ) : (
              <BigButton
                tone="go"
                disabled={disabled || !view.canComplete}
                onClick={() => openDialog('complete')}
              >
                Finish match…
              </BigButton>
            )}
          </div>
        </section>
        <SideControls side={view[right]} view={view} disabled={disabled} send={send} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <BigButton
          tone="neutral"
          disabled={disabled || !view.canUndo}
          onClick={() => send({ type: 'undo' })}
        >
          ↶ Undo last
        </BigButton>
        <BigButton
          tone="neutral"
          disabled={disabled || !view.canDeclare}
          onClick={() => openDialog('declare')}
        >
          Declare winner…
        </BigButton>
      </div>
    </main>
  );
}

function SideControls({
  side,
  view,
  disabled,
  send,
}: {
  side: SideView;
  view: MatchView;
  disabled: boolean;
  send: (cmd: OperatorCommandInput) => Promise<boolean>;
}) {
  const red = side.side === 'red';
  const { name, sub } = sideLabel(view, side.side);
  return (
    <section
      className={`flex flex-col gap-3 rounded-2xl p-3 ${red ? 'bg-aka-dark' : 'bg-neutral-200 text-neutral-950'} ${
        side.isWinner ? 'ring-4 ring-amber-400' : ''
      }`}
    >
      <div className="min-h-16">
        <p className="text-sm font-bold tracking-widest uppercase opacity-70">
          {red ? 'Red · Aka' : 'White · Shiro'}
        </p>
        <p className="min-w-0 wrap-break-word text-2xl font-bold">{name}</p>
        {sub && <p className="min-w-0 wrap-break-word opacity-70">{sub}</p>}
      </div>
      <div className="flex min-h-14 items-center gap-2" aria-label={`${side.score} points`}>
        {side.points.map((p) => (
          <span
            key={p.seq}
            className={`flex size-12 items-center justify-center rounded-full border-4 text-2xl font-black ${
              // Only the match's first point is circled, as on the display.
              !p.first ? 'border-transparent' : red ? 'border-white' : 'border-neutral-900'
            }`}
          >
            {p.symbol}
          </span>
        ))}
        <span className="ml-auto text-xl font-bold">{'▲'.repeat(side.hansoku)}</span>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-3">
        {TECHNIQUES.map((t) => (
          <button
            key={t}
            type="button"
            disabled={disabled || !view.canScore}
            onClick={() => void send({ type: 'score', side: side.side, technique: t })}
            className={`min-h-20 rounded-xl text-2xl font-black shadow active:scale-[0.97] disabled:opacity-40 ${
              red ? 'bg-white text-aka-dark' : 'bg-neutral-900 text-white'
            }`}
          >
            {TECHNIQUE_LABELS[t]}
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={disabled || !view.canScore}
        onClick={() => void send({ type: 'hansoku', side: side.side })}
        className="min-h-16 rounded-xl border-4 border-amber-400 bg-amber-400/20 text-xl font-bold active:scale-[0.97] disabled:opacity-40"
      >
        Hansoku ▲ ({side.hansoku})
      </button>
    </section>
  );
}

function QueuePanel({
  finished,
  queue,
  disabled,
  onLoad,
  onRemove,
}: {
  finished: MatchView | null;
  queue: MatchSummary[];
  disabled: boolean;
  onLoad: (matchId: number) => void;
  onRemove: (matchId: number) => Promise<boolean>;
}) {
  // The match waiting for a second tap to confirm removal.
  const [confirming, setConfirming] = useState<number | null>(null);
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      {finished && (
        <div className="rounded-2xl bg-neutral-900 p-4">
          <p className="text-sm tracking-widest text-neutral-400 uppercase">Last match</p>
          <p className="text-xl font-semibold">{finished.outcomeText}</p>
        </div>
      )}
      <h2 className="text-xl font-bold">Queue</h2>
      {queue.length === 0 && (
        <p className="text-neutral-400">No matches are queued on this court.</p>
      )}
      <ol className="flex flex-col gap-3">
        {queue.map((m, i) => (
          <li key={m.id} className="flex flex-col gap-3 rounded-2xl bg-neutral-900 p-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-2xl font-bold">
                  {m.matchNumber !== null ? `Match ${m.matchNumber}` : 'Match'}
                </h3>
                {(m.divisionName ?? m.roundLabel) && (
                  <p className="text-base text-neutral-400">
                    {[m.divisionName, m.roundLabel].filter(Boolean).join(' · ')}
                  </p>
                )}
                {!m.lineup && (
                  <p className="min-w-0 wrap-break-word text-lg">
                    <span className="font-semibold text-red-400">{m.red?.name ?? 'TBD'}</span>
                    <span className="text-neutral-500"> vs </span>
                    <span className="font-semibold">{m.white?.name ?? 'TBD'}</span>
                  </p>
                )}
              </div>
              {confirming === m.id ? (
                <div className="flex w-full flex-wrap items-center justify-end gap-3 sm:w-auto">
                  <span className="text-lg text-amber-300">Remove from this court?</span>
                  <QueueButton
                    tone="neutral"
                    disabled={disabled}
                    onClick={() => setConfirming(null)}
                  >
                    Keep
                  </QueueButton>
                  <QueueButton
                    tone="stop"
                    disabled={disabled}
                    onClick={async () => {
                      if (await onRemove(m.id)) setConfirming(null);
                    }}
                  >
                    Remove
                  </QueueButton>
                </div>
              ) : (
                // Remove… always sits in the right-hand column so the rows line up.
                <div className="flex gap-3">
                  {i === 0 && (
                    <QueueButton tone="go" disabled={disabled} onClick={() => onLoad(m.id)}>
                      Load
                    </QueueButton>
                  )}
                  <QueueButton
                    tone="neutral"
                    disabled={disabled}
                    onClick={() => setConfirming(m.id)}
                  >
                    Remove…
                  </QueueButton>
                </div>
              )}
            </div>
            {m.lineup && (
              <QueueLineup
                lineup={m.lineup}
                red={m.red?.name ?? 'TBD'}
                white={m.white?.name ?? 'TBD'}
              />
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}

/** A queued team match's line-up, read across like the scoreboard: red · position · white. */
function QueueLineup({ lineup, red, white }: { lineup: Lineup; red: string; white: string }) {
  const size = Math.max(lineup.red.length, lineup.white.length) === 3 ? 3 : 5;
  const name = (p: Lineup[Side][number] | undefined) =>
    p ? p.name : <span className="text-neutral-600 italic">Empty</span>;
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-800">
      <div className="grid grid-cols-[1fr_6.5rem_1fr] items-center text-lg font-bold">
        <span className="min-w-0 wrap-break-word bg-red-950/50 px-4 py-2 text-right text-red-300">
          {red}
        </span>
        <span className="text-center text-sm font-normal text-neutral-500">vs</span>
        <span className="min-w-0 wrap-break-word bg-neutral-800/70 px-4 py-2">{white}</span>
      </div>
      {teamPositions(size).map((pos, i) => (
        <div
          key={pos}
          className="grid grid-cols-[1fr_6.5rem_1fr] items-center border-t border-neutral-800 text-base"
        >
          <span className="min-w-0 wrap-break-word px-4 py-1.5 text-right">
            {name(lineup.red[i])}
          </span>
          <span className="text-center text-xs font-medium tracking-widest text-neutral-500 uppercase">
            {positionLabel(pos)}
          </span>
          <span className="min-w-0 wrap-break-word px-4 py-1.5">{name(lineup.white[i])}</span>
        </div>
      ))}
    </div>
  );
}

/** Who is fighting on a side: the bout's player for team matches, else the competitor. */
function sideLabel(view: MatchView, side: Side): { name: string; sub: string | null } {
  const competitor = view[side].competitor;
  if (view.team) {
    return {
      name: view.team.current[side]?.name ?? '—',
      sub: competitor?.name ?? sideName(side),
    };
  }
  return { name: competitor?.name ?? sideName(side), sub: competitor?.dojo || null };
}

/** The team scoresheet in one compact strip: every position, its players and result. */
function LineupStrip({
  view,
  team,
  order: [left, right],
}: {
  view: MatchView;
  team: TeamView;
  order: SideOrder;
}) {
  const marks = (row: TeamView['rows'][number], side: Side) => (
    <>
      {row.points[side].map((p) => (
        <span
          key={p.seq}
          className={`inline-flex size-[1.5em] items-center justify-center rounded-full border ${
            p.first ? 'border-current' : 'border-transparent'
          }`}
        >
          {p.symbol}
        </span>
      ))}
      {Array.from({ length: row.fusensho[side] }, (_, i) => (
        <span
          key={`f${i}`}
          className="inline-flex size-[1.5em] rounded-full border border-current align-middle"
        />
      ))}
      {'▲'.repeat(row.hansoku[side])}
    </>
  );
  return (
    <section className="flex flex-col gap-2 rounded-2xl bg-neutral-900 p-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 px-1 text-lg font-bold">
        <span className={`min-w-0 wrap-break-word ${left === 'red' ? 'text-red-400' : ''}`}>
          {view[left].competitor?.name ?? sideName(left)}
        </span>
        <span className="tabular order-last w-full shrink-0 text-center text-neutral-300 sm:order-none sm:w-auto">
          Wins {team.tally[left].wins}–{team.tally[right].wins} · Ippon {team.tally[left].ippon}–
          {team.tally[right].ippon}
        </span>
        <span
          className={`min-w-0 text-right wrap-break-word ${right === 'red' ? 'text-red-400' : ''}`}
        >
          {view[right].competitor?.name ?? sideName(right)}
        </span>
      </div>
      <ol className="grid auto-cols-fr grid-flow-col gap-1 overflow-x-auto">
        {team.rows.map((row) => {
          const w = row.result?.winner;
          return (
            <li
              key={row.index}
              className={`min-w-20 rounded-lg p-1.5 text-center text-xs sm:text-sm ${
                row.active ? 'bg-amber-400/20 ring-2 ring-amber-400 ring-inset' : 'bg-neutral-800'
              }`}
            >
              <p className="truncate font-bold tracking-wide uppercase opacity-70">{row.label}</p>
              <p
                className={`min-w-0 leading-tight wrap-break-word ${w === 'red' ? 'font-bold text-red-400' : 'text-red-300/80'}`}
              >
                {row.red?.name ?? '—'} <span className="font-mono">{marks(row, 'red')}</span>
              </p>
              <p
                className={`min-w-0 leading-tight wrap-break-word ${w === 'white' ? 'font-bold text-white' : 'text-neutral-400'}`}
              >
                {row.white?.name ?? '—'} <span className="font-mono">{marks(row, 'white')}</span>
              </p>
              <p className="h-5 text-amber-300">{row.endMark ?? (row.encho ? 'E…' : '')}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function TeamActions({
  view,
  team,
  disabled,
  send,
  openDialog,
}: {
  view: MatchView;
  team: TeamView;
  disabled: boolean;
  send: (cmd: OperatorCommandInput) => Promise<boolean>;
  openDialog: (d: Dialog) => void;
}) {
  // A level pool match can be finished as hikiwake, or the officials may call a daihyosen.
  if (view.canComplete || team.canStartDaihyosen) {
    return (
      <>
        {team.canStartDaihyosen && (
          <BigButton tone="warn" disabled={disabled} onClick={() => openDialog('daihyosen')}>
            Daihyosen…
          </BigButton>
        )}
        {view.canComplete && (
          <BigButton tone="go" disabled={disabled} onClick={() => openDialog('complete')}>
            {view.outcome?.winner === null ? 'Finish as hikiwake…' : 'Finish team match…'}
          </BigButton>
        )}
      </>
    );
  }
  return (
    <>
      {team.canDrawBout && (
        <BigButton
          tone="neutral"
          disabled={disabled}
          onClick={() => send({ type: 'completeBout', draw: true })}
        >
          Hikiwake (draw)
        </BigButton>
      )}
      <BigButton
        tone="go"
        disabled={disabled || !team.canFinishBout}
        onClick={() => send({ type: 'completeBout', draw: false })}
      >
        Finish {team.current.label.toLowerCase()}
      </BigButton>
    </>
  );
}

function DaihyosenDialog({
  view,
  team,
  disabled,
  onCancel,
  onConfirm,
}: {
  view: MatchView;
  team: TeamView;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: (red: number | null, white: number | null) => void;
}) {
  const [picked, setPicked] = useState<Record<Side, number | null>>({ red: null, white: null });
  return (
    <Modal title="Daihyosen" onCancel={onCancel}>
      <p className="text-neutral-300">
        The teams are level. Each team sends one representative; the first point wins, with no time
        limit.
      </p>
      <div className="grid grid-cols-2 gap-3">
        {(['red', 'white'] as const).map((s) => (
          <div key={s} className="flex flex-col gap-2">
            <p className={`font-bold ${s === 'red' ? 'text-red-400' : ''}`}>
              {view[s].competitor?.name ?? sideName(s)}
            </p>
            {team.members[s].map(({ position, member }) => (
              <Choice
                key={position}
                selected={picked[s] === position}
                onClick={() => setPicked((p) => ({ ...p, [s]: position }))}
              >
                {member.name}
              </Choice>
            ))}
          </div>
        ))}
      </div>
      <DialogActions
        confirmLabel="Start daihyosen"
        disabled={disabled}
        onCancel={onCancel}
        onConfirm={() => onConfirm(picked.red, picked.white)}
      />
    </Modal>
  );
}

const REASON_PRESETS = ['Hantei (judges decision)', 'Injury', 'Withdrawal', 'No-show'];

function DeclareDialog({
  view,
  disabled,
  onCancel,
  onConfirm,
}: {
  view: MatchView;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: (side: Side, resultType: DeclarableResultType, reason: string) => void;
}) {
  const [side, setSide] = useState<Side | null>(null);
  const [resultType, setResultType] = useState<DeclarableResultType>('decision');
  const [reason, setReason] = useState('');
  return (
    <Modal title="Declare a winner" onCancel={onCancel}>
      <div className="grid grid-cols-2 gap-3">
        {(['red', 'white'] as const).map((s) => (
          <Choice key={s} selected={side === s} onClick={() => setSide(s)}>
            {sideLabel(view, s).name} ({sideName(s)})
          </Choice>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Choice selected={resultType === 'decision'} onClick={() => setResultType('decision')}>
          Decision
        </Choice>
        <Choice selected={resultType === 'forfeit'} onClick={() => setResultType('forfeit')}>
          Forfeit
        </Choice>
      </div>
      <div className="flex flex-wrap gap-2">
        {REASON_PRESETS.map((r) => (
          <SmallButton key={r} onClick={() => setReason(r)}>
            {r}
          </SmallButton>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-neutral-400">Reason (required)</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          className="rounded-lg bg-neutral-800 px-3 py-3 text-lg"
        />
      </label>
      <DialogActions
        confirmLabel="Declare"
        disabled={disabled || side === null || reason.trim() === ''}
        onCancel={onCancel}
        onConfirm={() => side && onConfirm(side, resultType, reason.trim())}
      />
    </Modal>
  );
}

const HOLD_MS = 600;

/**
 * Opens only after being held down for HOLD_MS, so a stray tap during scoring does
 * nothing but show how to use it. Keyboard activation opens it directly.
 */
function HoldButton({
  disabled,
  onHold,
  children,
}: {
  disabled: boolean;
  onHold: () => void;
  children: ReactNode;
}) {
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!hint) return;
    const id = setTimeout(() => setHint(false), 2_500);
    return () => clearTimeout(id);
  }, [hint]);

  const start = () => {
    if (disabled) return;
    setHint(false);
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setHolding(false);
      onHold();
    }, HOLD_MS);
  };
  // Released (or slid off) before the hold finished.
  const cancel = () => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
    setHint(true);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => e.detail === 0 && onHold()}
      className="relative min-h-12 touch-none overflow-hidden rounded-lg bg-neutral-800 px-3 text-lg font-semibold select-none disabled:opacity-40"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-amber-500/40"
        style={{
          width: holding ? '100%' : '0%',
          transition: holding ? `width ${HOLD_MS}ms linear` : 'none',
        }}
      />
      <span className="relative">{hint ? 'Hold to return to queue' : children}</span>
    </button>
  );
}

/** Who is refereeing the loaded match. Optional: it never blocks scoring. */
function ShimpanStrip({
  shimpan,
  disabled,
  onEdit,
}: {
  shimpan: Shimpan | null;
  disabled: boolean;
  onEdit: () => void;
}) {
  const name = (p: { name: string } | null) => p?.name ?? '—';
  return (
    <div className="mx-3 mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-neutral-900 px-4 py-2 text-base">
      <span className="font-semibold text-neutral-400">Shimpan</span>
      {shimpan ? (
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
          <span>
            <span className="text-neutral-400">Shushin</span> {name(shimpan.shushin)}
          </span>
          {/* One fukushin per line: names written "Last, First" already hold a comma. */}
          <span className="flex items-baseline gap-x-1">
            <span className="text-neutral-400">Fukushin</span>
            <span className="flex flex-col">
              <span>{name(shimpan.fukushin[0])}</span>
              <span>{name(shimpan.fukushin[1])}</span>
            </span>
          </span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 text-neutral-500">Not noted (optional)</span>
      )}
      <SmallButton disabled={disabled} onClick={onEdit}>
        {shimpan ? 'Change' : 'Add'}
      </SmallButton>
    </div>
  );
}

function ShimpanDialog({
  courtNumber,
  match,
  disabled,
  onCancel,
  onConfirm,
}: {
  courtNumber: number;
  match: MatchSummary;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: (shimpan: ShimpanIds) => void;
}) {
  const [draft, setDraft] = useState(() => toShimpanIds(match.shimpan));
  const [people, setPeople] = useState<PlayerDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/players')
      .then((r) => r.json() as Promise<{ ok: boolean; data?: PlayerDto[] }>)
      .then((r) => !cancelled && setPeople(r.data ?? []))
      .catch(() => !cancelled && setLoadError('Could not load the list of shimpan'));
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <Modal title="Shimpan for this match" onCancel={onCancel}>
      <p className="text-neutral-400">
        Optional. If you're not sure who is refereeing, leave it; the admin can fill it in later.
      </p>
      {loadError && <p className="text-amber-300">{loadError}</p>}
      <ShimpanFields
        value={draft}
        onChange={setDraft}
        people={people ?? []}
        courtNumber={courtNumber}
        competitors={matchCompetitors(match, people ?? [])}
        selectClassName="w-full rounded-lg bg-neutral-800 px-3 py-3 text-lg"
        disabled={people === null}
      />
      <DialogActions
        confirmLabel="Save"
        disabled={disabled || people === null}
        onCancel={onCancel}
        onConfirm={() => onConfirm(draft)}
      />
    </Modal>
  );
}

function ReturnToQueueDialog({
  disabled,
  onCancel,
  onConfirm,
}: {
  disabled: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <Modal title="Return to queue?" onCancel={onCancel}>
      <p className="text-lg text-amber-300">
        The match goes back to the front of this court's queue. Any points, hansoku and time
        recorded so far are cleared; it starts fresh when loaded again.
      </p>
      <div className="flex flex-wrap gap-2">
        {RETURN_TO_QUEUE_REASONS.map((r) => (
          <SmallButton key={r} onClick={() => setReason(r)}>
            {r}
          </SmallButton>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-neutral-400">Reason (required)</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          className="rounded-lg bg-neutral-800 px-3 py-3 text-lg"
        />
      </label>
      <DialogActions
        confirmLabel="Return to queue"
        disabled={disabled || reason.trim() === ''}
        onCancel={onCancel}
        onConfirm={() => onConfirm(reason.trim())}
      />
    </Modal>
  );
}

function SetTimeDialog({
  view,
  disabled,
  onCancel,
  onConfirm,
}: {
  view: MatchView;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: (ms: number) => void;
}) {
  const initial = Math.ceil(view.timerMs / 1000);
  const [minutes, setMinutes] = useState(Math.floor(initial / 60));
  const [seconds, setSeconds] = useState(initial % 60);
  const ms = (minutes * 60 + seconds) * 1000;
  return (
    <Modal title="Set time" onCancel={onCancel}>
      <div className="flex items-end justify-center gap-3">
        <NumberField label="Min" value={minutes} max={60} onChange={setMinutes} />
        <span className="pb-3 text-4xl">:</span>
        <NumberField label="Sec" value={seconds} max={59} onChange={setSeconds} />
      </div>
      {view.phase === 'regulation' && (
        <SmallButton onClick={() => onConfirm(view.matchTimeMs)} disabled={disabled}>
          Reset to full match time ({formatClock(view.matchTimeMs)})
        </SmallButton>
      )}
      <DialogActions
        confirmLabel={`Set ${formatClock(ms)}`}
        disabled={disabled || ms > 3_600_000}
        onCancel={onCancel}
        onConfirm={() => onConfirm(ms)}
      />
    </Modal>
  );
}

function NumberField({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const clamp = (v: number) => Math.min(max, Math.max(0, Number.isFinite(v) ? Math.trunc(v) : 0));
  return (
    <label className="flex flex-col items-center gap-1">
      <span className="text-sm text-neutral-400">{label}</span>
      <SmallButton onClick={() => onChange(clamp(value + 1))}>▲</SmallButton>
      <input
        inputMode="numeric"
        aria-label={label === 'Min' ? 'Minutes' : 'Seconds'}
        value={value}
        onChange={(e) => onChange(clamp(Number(e.target.value)))}
        className="font-clock w-24 rounded-lg bg-neutral-800 py-2 text-center text-4xl"
      />
      <SmallButton onClick={() => onChange(clamp(value - 1))}>▼</SmallButton>
    </label>
  );
}

function ConfirmDialog({
  title,
  body,
  confirmLabel,
  disabled,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title={title} onCancel={onCancel}>
      <p className="text-2xl font-semibold text-amber-300">{body}</p>
      <DialogActions
        confirmLabel={confirmLabel}
        disabled={disabled}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </Modal>
  );
}

function Modal({
  title,
  children,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-10 flex overflow-y-auto bg-black/70 p-4" onClick={onCancel}>
      <div
        role="dialog"
        aria-label={title}
        className="m-auto flex w-full max-w-lg flex-col gap-4 rounded-2xl bg-neutral-900 p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-2xl font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

function DialogActions({
  confirmLabel,
  disabled,
  onCancel,
  onConfirm,
}: {
  confirmLabel: string;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 pt-2">
      <BigButton tone="neutral" onClick={onCancel}>
        Cancel
      </BigButton>
      <BigButton tone="go" disabled={disabled} onClick={onConfirm}>
        {confirmLabel}
      </BigButton>
    </div>
  );
}

const TONES = {
  go: 'bg-emerald-600 text-white',
  stop: 'bg-red-600 text-white',
  warn: 'bg-amber-400 text-black',
  neutral: 'bg-neutral-700 text-white',
} as const;

/** Fixed-size queue action, so Load, Remove, Keep line up whatever their label. */
function QueueButton({
  tone,
  disabled,
  onClick,
  children,
}: {
  tone: keyof typeof TONES;
  disabled?: boolean;
  onClick: () => unknown;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void onClick()}
      className={`h-12 w-28 shrink-0 rounded-xl text-base font-bold active:scale-[0.98] disabled:opacity-40 ${TONES[tone]}`}
    >
      {children}
    </button>
  );
}

function BigButton({
  tone,
  disabled,
  onClick,
  children,
}: {
  tone: keyof typeof TONES;
  disabled?: boolean;
  onClick: () => unknown;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void onClick()}
      className={`min-h-16 rounded-xl px-6 text-xl font-bold active:scale-[0.98] disabled:opacity-40 ${TONES[tone]}`}
    >
      {children}
    </button>
  );
}

function SmallButton({
  disabled,
  onClick,
  children,
}: {
  disabled?: boolean;
  onClick: () => unknown;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void onClick()}
      className="min-h-12 rounded-lg bg-neutral-800 px-3 text-lg font-semibold active:bg-neutral-700 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function Choice({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`min-h-14 rounded-xl border-2 px-3 text-lg font-semibold ${
        selected ? 'border-amber-400 bg-amber-400/20' : 'border-neutral-700 bg-neutral-800'
      }`}
    >
      {children}
    </button>
  );
}
