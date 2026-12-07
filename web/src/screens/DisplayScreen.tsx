import {
  courtLetter,
  describeOutcome,
  matchView,
  nextQueued,
  sideName,
  type MatchSummary,
  type Side,
  type SideView,
  type TeamView,
} from '@kendo/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DisplayLinkIndicator } from '../components/ConnectionBadge.js';
import { useSideOrder, type SideOrder } from '../components/SideOrder.js';
import { useCourt, useServerNow } from '../realtime/hooks.js';

/**
 * Client-facing scoreboard. All sizes are viewport units so it scales to any screen.
 * Red is on the right by default, as the shimpan sees the court.
 */
export function DisplayScreen({ courtNumber }: { courtNumber: number }) {
  const { view } = useCourt(courtNumber, 'display');
  const now = useServerNow(view.clockOffsetMs);
  const snapshot = view.snapshot;
  const match = snapshot ? matchView(snapshot, now) : null;
  const { order, swap } = useSideOrder('display', true);

  // The swap button shows for a few seconds after the mouse moves or the screen is tapped.
  const [controls, setControls] = useState(false);
  const hideControls = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wake = () => {
    setControls(true);
    clearTimeout(hideControls.current);
    hideControls.current = setTimeout(() => setControls(false), 3_000);
  };
  useEffect(() => () => clearTimeout(hideControls.current), []);

  return (
    <div
      className={`fixed inset-0 flex flex-col overflow-hidden bg-black text-white select-none ${
        controls ? '' : 'cursor-none'
      }`}
      onDoubleClick={toggleFullscreen}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      {view.fatalError ? (
        <Centered>
          <p className="text-[4vw] font-bold">Court {courtLetter(courtNumber)}</p>
          <p className="text-[2vw] text-amber-300">{view.fatalError}</p>
        </Centered>
      ) : !snapshot ? (
        <Centered>
          <p className="text-[4vw] font-bold">Court {courtLetter(courtNumber)}</p>
          <p className="text-[2vw] text-neutral-400">Connecting…</p>
        </Centered>
      ) : match?.team ? (
        <TeamMatch
          courtNumber={courtNumber}
          view={match}
          team={match.team}
          next={match.completed ? nextQueued(snapshot) : null}
          order={order}
        />
      ) : match && !match.completed ? (
        <LiveMatch courtNumber={courtNumber} view={match} order={order} />
      ) : match ? (
        <FinishedMatch
          courtNumber={courtNumber}
          view={match}
          next={nextQueued(snapshot)}
          order={order}
        />
      ) : (
        <Idle courtNumber={courtNumber} next={nextQueued(snapshot)} order={order} />
      )}
      {controls && (
        <button
          type="button"
          onClick={swap}
          onDoubleClick={(e) => e.stopPropagation()}
          className="fixed bottom-[1vw] left-[1vw] rounded-full bg-black/70 px-[1.2vw] py-[0.6vw] text-[1.2vw] font-semibold text-white ring-1 ring-white/40"
        >
          ⇄ Swap sides
        </button>
      )}
      <DisplayLinkIndicator status={view.status} />
    </div>
  );
}

type View = NonNullable<ReturnType<typeof matchView>>;

/**
 * Long names wrap instead of being cut off; on the team screen, where every row has a
 * fixed share of the height, they also step down a size so two lines still fit.
 */
const isLong = (name: string | undefined, chars: number) => (name?.length ?? 0) > chars;

function LiveMatch({
  courtNumber,
  view,
  order,
}: {
  courtNumber: number;
  view: View;
  order: SideOrder;
}) {
  return (
    <>
      <Header courtNumber={courtNumber} match={view.match} />
      <div className="grid min-h-0 flex-1 grid-cols-2">
        {order.map((s) => (
          <SidePanel key={s} side={view[s]} onLeft={s === order[0]} />
        ))}
      </div>
      {/* No clock here on purpose: players must not see the time. The operator tablet has it. */}
      {(view.phase === 'encho' || (view.outcomeText && view.progress === 'decided')) && (
        <footer className="flex h-[16vh] items-center justify-center gap-[3vw] bg-neutral-950">
          {view.phase === 'encho' && (
            <span className="rounded-[1vw] bg-amber-400 px-[2vw] py-[0.5vh] text-[min(5vw,9vh)] leading-none font-black text-black">
              ENCHO
            </span>
          )}
          {view.outcomeText && view.progress === 'decided' && (
            <span className="text-center text-[min(3.5vw,6vh)] leading-tight font-black text-balance wrap-break-word text-amber-400">
              {view.outcomeText}
            </span>
          )}
        </footer>
      )}
    </>
  );
}

function FinishedMatch({
  courtNumber,
  view,
  next,
  order,
}: {
  courtNumber: number;
  view: View;
  next: MatchSummary | null;
  order: SideOrder;
}) {
  return (
    <>
      <Header courtNumber={courtNumber} match={view.match} />
      <div className="grid min-h-0 flex-1 grid-cols-2">
        {order.map((s) => (
          <SidePanel key={s} side={view[s]} onLeft={s === order[0]} />
        ))}
      </div>
      <footer className="flex h-[30vh] flex-col items-center justify-center gap-[2vh] bg-neutral-950">
        <span className="px-[2vw] text-center text-[min(5vw,8vh)] leading-tight font-black text-balance wrap-break-word text-amber-400">
          {view.outcomeText}
        </span>
        {next && <NextLine next={next} order={order} />}
      </footer>
    </>
  );
}

function Idle({
  courtNumber,
  next,
  order,
}: {
  courtNumber: number;
  next: MatchSummary | null;
  order: SideOrder;
}) {
  return (
    <Centered>
      <p className="text-[3vw] tracking-[0.3em] text-neutral-400 uppercase">Court</p>
      <p className="text-[25vh] leading-none font-black">{courtLetter(courtNumber)}</p>
      {next ? (
        <NextLine next={next} order={order} />
      ) : (
        <p className="text-[min(3.2vw,5.5vh)] text-neutral-500">No matches queued</p>
      )}
    </Centered>
  );
}

function Header({ courtNumber, match }: { courtNumber: number; match: MatchSummary }) {
  return (
    <header className="flex h-[9vh] items-center justify-between gap-[2vw] bg-neutral-900 px-[2vw] text-[3.6vh]">
      <span className="shrink-0 font-bold tracking-widest uppercase">
        Court {courtLetter(courtNumber)}
      </span>
      {/* Shimpan in the header's spare room, so no layout below loses height. One fukushin
          per line: names written "Last, First" already hold a comma. */}
      {match.shimpan && (
        <span className="grid shrink-0 grid-cols-[auto_auto_auto_auto] items-baseline gap-x-[0.6vw] text-[2.8vh] leading-tight text-neutral-400">
          <span>Shushin</span>
          <span className="max-w-[24vw] truncate text-neutral-200">
            {match.shimpan.shushin?.name ?? '—'}
          </span>
          <span className="ml-[1vw]">Fukushin</span>
          <span className="max-w-[24vw] truncate text-neutral-200">
            {match.shimpan.fukushin[0]?.name ?? '—'}
          </span>
          <span className="col-start-4 max-w-[24vw] truncate text-neutral-200">
            {match.shimpan.fukushin[1]?.name ?? '—'}
          </span>
        </span>
      )}
      <span className="line-clamp-2 min-w-0 text-right leading-tight text-neutral-300">
        {match.matchNumber !== null && `Match ${match.matchNumber}`}
        {match.divisionName && ` · ${match.divisionName}`}
        {match.roundLabel && ` · ${match.roundLabel}`}
      </span>
    </header>
  );
}

/** Team match: the bout on the mat large, with the whole scoresheet below it. */
function TeamMatch({
  courtNumber,
  view,
  team,
  next,
  order,
}: {
  courtNumber: number;
  view: View;
  team: TeamView;
  next: MatchSummary | null;
  order: SideOrder;
}) {
  const [left, right] = order;
  // The result's "Wins 3–1, ippon…" reason is always red–white, so drop it: the tally above
  // already shows it in screen order.
  const outcome = view.outcome;
  const banner =
    !outcome || !(view.completed || view.canComplete)
      ? null
      : outcome.reason?.startsWith('Wins ')
        ? describeOutcome(
            { ...outcome, reason: null },
            outcome.winner ? view[outcome.winner].competitor : null,
          )
        : view.outcomeText;
  const teamName = (side: Side) => (
    <span
      className={`flex min-w-0 items-center px-[2vw] py-[1vh] leading-tight text-balance wrap-break-word ${
        side === 'red' ? 'bg-aka' : 'bg-shiro text-black'
      } ${side === right ? 'justify-end text-right' : ''} ${teamNameSize(view[side].competitor?.name)}`}
    >
      {view[side].competitor?.name ?? sideName(side)}
    </span>
  );
  return (
    <>
      <Header courtNumber={courtNumber} match={view.match} />
      <div className="grid min-h-[10vh] shrink-0 grid-cols-[1fr_auto_1fr] items-stretch bg-neutral-950 font-black">
        {teamName(left)}
        {/* The tally reads left to right like the names around it. */}
        <span className="tabular self-center px-[2vw] text-center text-[min(3.4vw,5.5vh)] leading-none">
          {team.tally[left].wins}–{team.tally[right].wins}
          <span className="block text-[min(2vw,3.2vh)] font-semibold text-neutral-400">
            wins · ippon {team.tally[left].ippon}–{team.tally[right].ippon}
          </span>
        </span>
        {teamName(right)}
      </div>
      {/* Once the team result is known, the banner takes the finished bout's place. */}
      {!view.completed && !banner && (
        <div className="flex h-[30vh] flex-col">
          <p className="flex h-[5vh] items-center justify-center bg-neutral-900 text-[min(2.2vw,3.6vh)] font-black tracking-widest uppercase">
            {team.current.label}
            {view.phase === 'encho' && team.current.label !== 'Daihyosen' && (
              <span className="text-amber-400">&nbsp;· Encho</span>
            )}
          </p>
          <div className="grid min-h-0 flex-1 grid-cols-2">
            {order.map((s) => (
              <BoutSide
                key={s}
                side={view[s]}
                name={team.current[s]?.name}
                onLeft={s === order[0]}
              />
            ))}
          </div>
        </div>
      )}
      <ScoreSheet team={team} order={order} />
      {banner && (
        <footer className="flex min-h-[12vh] flex-col items-center justify-center gap-[0.5vh] bg-neutral-950 py-[1.5vh]">
          <span className="px-[2vw] text-center text-[min(3.5vw,6vh)] leading-tight font-black text-balance wrap-break-word text-amber-400">
            {banner}
          </span>
          {next && <NextLine next={next} order={order} />}
        </footer>
      )}
    </>
  );
}

const teamNameSize = (name: string | undefined) =>
  isLong(name, 22) ? 'text-[min(2.6vw,4.2vh)]' : 'text-[min(3.4vw,5.5vh)]';

/**
 * Point marks grow outward from the middle of the screen, so the match's first point sits
 * by the centre: the left side's read right to left, the right side's left to right.
 */
const outward = (onLeft: boolean) => (onLeft ? 'flex-row-reverse' : '');

function BoutSide({
  side,
  name,
  onLeft,
}: {
  side: SideView;
  name: string | undefined;
  onLeft: boolean;
}) {
  const red = side.side === 'red';
  return (
    <section
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-[1vh] overflow-hidden px-[2vw] ${
        red ? 'bg-aka-dark text-white' : 'bg-neutral-200 text-black'
      }`}
    >
      <p
        className={`w-full text-center leading-tight font-black text-balance wrap-break-word ${
          isLong(name, 18) ? 'text-[min(3.4vw,5.5vh)]' : 'text-[min(5vw,8.5vh)]'
        }`}
      >
        {name ?? '—'}
      </p>
      <div className={`flex h-[9vh] items-center gap-[1.2vw] ${outward(onLeft)}`}>
        {side.points.map((p) => (
          <span
            key={p.seq}
            className={`flex size-[min(8vw,9vh)] items-center justify-center rounded-full border-[0.5vw] text-[min(5vw,6vh)] font-black ${circle(
              p.first,
              red,
            )}`}
          >
            {p.symbol}
          </span>
        ))}
        <span className="text-[min(3.5vw,5vh)]">{'▲'.repeat(side.hansoku)}</span>
      </div>
    </section>
  );
}

/** One row per position, like the paper sheet, with the sides in screen order. */
function ScoreSheet({ team, order }: { team: TeamView; order: SideOrder }) {
  const [left, right] = order;
  const name = (row: TeamView['rows'][number], side: Side) => (
    <span
      className={`min-w-0 leading-tight wrap-break-word ${side === right ? 'text-right' : ''} ${
        isLong(row[side]?.name, 24) ? 'text-[0.85em]' : ''
      } ${row.result?.winner === side ? 'font-black' : 'text-neutral-400'}`}
    >
      {row[side]?.name ?? '—'}
    </span>
  );
  const marks = (row: TeamView['rows'][number], side: Side) => (
    <span
      className={`inline-flex items-center gap-[0.4vw] font-mono font-bold ${outward(side === left)}`}
    >
      {row.points[side].map((p) => (
        <span
          key={p.seq}
          className={`inline-flex size-[1.6em] items-center justify-center rounded-full border-[0.15em] ${
            p.first ? 'border-current' : 'border-transparent'
          }`}
        >
          {p.symbol}
        </span>
      ))}
      {Array.from({ length: row.fusensho[side] }, (_, i) => (
        <span
          key={`f${i}`}
          className="inline-flex size-[1.6em] rounded-full border-[0.15em] border-current"
        />
      ))}
      {row.hansoku[side] > 0 && (
        <span className="mx-[0.5vw] text-amber-300">{'▲'.repeat(row.hansoku[side])}</span>
      )}
    </span>
  );
  return (
    // The sheet fills the height left over, sized so every row fits even when each one has
    // two lines (a finished bout's mark, or a wrapped name): about 2.6em per row.
    <div className="min-h-0 flex-1 [container-type:size]">
      <div
        className="flex h-full flex-col justify-center gap-[0.2em] px-[2vw] py-[0.3em]"
        style={{ fontSize: `min(2.6vw, ${100 / (team.rows.length * 2.625 + 0.4)}cqh)` }}
      >
        {team.rows.map((row) => (
          <div
            key={row.index}
            className={`grid grid-cols-[1fr_4.6em_5.5em_4.6em_1fr] items-center gap-[1vw] rounded-[0.5vw] px-[1vw] py-[0.15em] ${
              row.active ? 'bg-amber-400/20 ring-2 ring-amber-400' : 'bg-neutral-900'
            }`}
          >
            {name(row, left)}
            {marks(row, left)}
            <span className="text-center leading-tight">
              <span className="block text-[0.7em] tracking-wider text-neutral-400 uppercase">
                {row.label}
              </span>
              <span className="font-bold text-amber-300">
                {row.endMark ?? (row.encho ? 'E…' : '')}
              </span>
            </span>
            {marks(row, right)}
            {name(row, right)}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Only the match's first point is circled, as on a paper scoreboard. Later points keep a
 * transparent ring so every letter takes the same space.
 */
const circle = (first: boolean, onRed: boolean) =>
  first ? (onRed ? 'border-white' : 'border-black') : 'border-transparent';

function SidePanel({ side, onLeft }: { side: SideView; onLeft: boolean }) {
  const red = side.side === 'red';
  const base = red ? 'bg-aka text-white' : 'bg-shiro text-black';
  return (
    <section
      className={`relative flex min-w-0 flex-col items-center justify-center gap-[3vh] px-[2vw] ${base} ${
        side.isWinner ? 'ring-[1vw] ring-amber-400 ring-inset' : ''
      }`}
    >
      <div className="w-full text-center">
        <p className="text-[min(6vw,10vh)] leading-tight font-black text-balance wrap-break-word">
          {side.competitor?.name ?? (red ? 'Red' : 'White')}
        </p>
        {side.competitor?.dojo && (
          <p
            className={`text-[min(3.2vw,5.5vh)] text-balance wrap-break-word ${red ? 'text-red-100' : 'text-neutral-600'}`}
          >
            {side.competitor.dojo}
          </p>
        )}
      </div>
      <div className={`flex h-[16vh] items-center gap-[1.5vw] ${outward(onLeft)}`}>
        {side.points.map((p) => (
          <span
            key={p.seq}
            className={`flex size-[min(11vw,16vh)] items-center justify-center rounded-full border-[0.6vw] text-[min(7vw,10vh)] font-black ${circle(
              p.first,
              red,
            )}`}
          >
            {p.symbol}
          </span>
        ))}
      </div>
      <div
        className="flex h-[6vh] items-center gap-[1vw] text-[min(4vw,6vh)]"
        aria-label={`${side.hansoku} hansoku`}
      >
        {Array.from({ length: side.hansoku }, (_, i) => (
          <span key={i}>▲</span>
        ))}
      </div>
    </section>
  );
}

function NextLine({ next, order }: { next: MatchSummary; order: SideOrder }) {
  const [left, right] = order;
  const name = (side: Side) => (
    <span className={`font-semibold ${side === 'red' ? 'text-red-400' : 'text-white'}`}>
      {next[side]?.name ?? 'TBD'}
    </span>
  );
  return (
    <p className="px-[2vw] text-center text-[min(3.2vw,5.5vh)] text-balance text-neutral-300">
      Next{next.matchNumber !== null && ` · Match ${next.matchNumber}`}
      {next.roundLabel && ` · ${next.roundLabel}`}: {name(left)}
      {' vs '}
      {name(right)}
    </p>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-[2vh]">{children}</div>
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => undefined);
}
