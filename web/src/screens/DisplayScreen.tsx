import {
  courtLetter,
  matchView,
  nextQueued,
  type MatchSummary,
  type Side,
  type SideView,
  type TeamView,
} from '@kendo/shared';
import type { ReactNode } from 'react';
import { DisplayLinkIndicator } from '../components/ConnectionBadge.js';
import { useCourt, useServerNow } from '../realtime/hooks.js';

/** Client-facing scoreboard. All sizes are viewport units so it scales to any screen. */
export function DisplayScreen({ courtNumber }: { courtNumber: number }) {
  const { view } = useCourt(courtNumber, 'display');
  const now = useServerNow(view.clockOffsetMs);
  const snapshot = view.snapshot;
  const match = snapshot ? matchView(snapshot, now) : null;

  return (
    <div
      className="fixed inset-0 flex cursor-none flex-col overflow-hidden bg-black text-white select-none"
      onDoubleClick={toggleFullscreen}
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
        />
      ) : match && !match.completed ? (
        <LiveMatch courtNumber={courtNumber} view={match} />
      ) : match ? (
        <FinishedMatch courtNumber={courtNumber} view={match} next={nextQueued(snapshot)} />
      ) : (
        <Idle courtNumber={courtNumber} next={nextQueued(snapshot)} />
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

function LiveMatch({ courtNumber, view }: { courtNumber: number; view: View }) {
  return (
    <>
      <Header courtNumber={courtNumber} match={view.match} />
      <div className="grid min-h-0 flex-1 grid-cols-2">
        <SidePanel side={view.red} />
        <SidePanel side={view.white} />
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
}: {
  courtNumber: number;
  view: View;
  next: MatchSummary | null;
}) {
  return (
    <>
      <Header courtNumber={courtNumber} match={view.match} />
      <div className="grid min-h-0 flex-1 grid-cols-2">
        <SidePanel side={view.red} />
        <SidePanel side={view.white} />
      </div>
      <footer className="flex h-[30vh] flex-col items-center justify-center gap-[2vh] bg-neutral-950">
        <span className="px-[2vw] text-center text-[min(5vw,8vh)] leading-tight font-black text-balance wrap-break-word text-amber-400">
          {view.outcomeText}
        </span>
        {next && <NextLine next={next} />}
      </footer>
    </>
  );
}

function Idle({ courtNumber, next }: { courtNumber: number; next: MatchSummary | null }) {
  return (
    <Centered>
      <p className="text-[3vw] tracking-[0.3em] text-neutral-400 uppercase">Court</p>
      <p className="text-[25vh] leading-none font-black">{courtLetter(courtNumber)}</p>
      {next ? (
        <NextLine next={next} />
      ) : (
        <p className="text-[2.5vw] text-neutral-500">No matches queued</p>
      )}
    </Centered>
  );
}

function Header({ courtNumber, match }: { courtNumber: number; match: MatchSummary }) {
  return (
    <header className="flex h-[9vh] items-center justify-between gap-[2vw] bg-neutral-900 px-[2vw] text-[3vh]">
      <span className="shrink-0 font-bold tracking-widest uppercase">
        Court {courtLetter(courtNumber)}
      </span>
      <span className="flex min-w-0 flex-col items-end leading-tight">
        <span className="text-neutral-300">
          {match.matchNumber !== null && `Match ${match.matchNumber}`}
          {match.divisionName && ` · ${match.divisionName}`}
          {match.roundLabel && ` · ${match.roundLabel}`}
        </span>
        {/* Shimpan in the header's spare room, so no layout below loses height. */}
        {match.shimpan && (
          <span className="text-[2.2vh] text-neutral-400">
            Shushin <span className="text-neutral-200">{match.shimpan.shushin?.name ?? '—'}</span>
            {' · '}Fukushin{' '}
            <span className="text-neutral-200">
              {match.shimpan.fukushin[0]?.name ?? '—'}, {match.shimpan.fukushin[1]?.name ?? '—'}
            </span>
          </span>
        )}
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
}: {
  courtNumber: number;
  view: View;
  team: TeamView;
  next: MatchSummary | null;
}) {
  const banner = view.completed || view.canComplete ? view.outcomeText : null;
  return (
    <>
      <Header courtNumber={courtNumber} match={view.match} />
      <div className="grid min-h-[10vh] shrink-0 grid-cols-[1fr_auto_1fr] items-stretch bg-neutral-950 font-black">
        <span
          className={`flex min-w-0 items-center bg-aka px-[2vw] py-[1vh] leading-tight text-balance wrap-break-word ${teamNameSize(view.red.competitor?.name)}`}
        >
          {view.red.competitor?.name ?? 'Red'}
        </span>
        <span className="tabular self-center px-[2vw] text-center text-[min(3.4vw,5.5vh)] leading-none">
          {team.tally.red.wins}–{team.tally.white.wins}
          <span className="block text-[min(1.6vw,2.6vh)] font-semibold text-neutral-400">
            wins · ippon {team.tally.red.ippon}–{team.tally.white.ippon}
          </span>
        </span>
        <span
          className={`flex min-w-0 items-center justify-end bg-shiro px-[2vw] py-[1vh] text-right leading-tight text-balance wrap-break-word text-black ${teamNameSize(view.white.competitor?.name)}`}
        >
          {view.white.competitor?.name ?? 'White'}
        </span>
      </div>
      {!view.completed && (
        <div className="flex h-[34vh] flex-col">
          <p className="flex h-[5vh] items-center justify-center bg-neutral-900 text-[min(2.2vw,3.6vh)] font-black tracking-widest uppercase">
            {team.current.label}
            {view.phase === 'encho' && team.current.label !== 'Daihyosen' && (
              <span className="text-amber-400">&nbsp;· Encho</span>
            )}
          </p>
          <div className="grid min-h-0 flex-1 grid-cols-2">
            <BoutSide side={view.red} name={team.current.red?.name} />
            <BoutSide side={view.white} name={team.current.white?.name} />
          </div>
        </div>
      )}
      <ScoreSheet team={team} />
      {banner && (
        <footer className="flex min-h-[12vh] flex-col items-center justify-center gap-[0.5vh] bg-neutral-950 py-[1.5vh]">
          <span className="px-[2vw] text-center text-[min(3.5vw,6vh)] leading-tight font-black text-balance wrap-break-word text-amber-400">
            {banner}
          </span>
          {next && <NextLine next={next} />}
        </footer>
      )}
    </>
  );
}

const teamNameSize = (name: string | undefined) =>
  isLong(name, 22) ? 'text-[min(2.6vw,4.2vh)]' : 'text-[min(3.4vw,5.5vh)]';

function BoutSide({ side, name }: { side: SideView; name: string | undefined }) {
  const red = side.side === 'red';
  return (
    <section
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-[1.5vh] overflow-hidden px-[2vw] ${
        red ? 'bg-aka-dark text-white' : 'bg-neutral-200 text-black'
      }`}
    >
      <p
        className={`w-full text-center leading-tight font-black text-balance wrap-break-word ${
          isLong(name, 18) ? 'text-[min(3.2vw,5.5vh)]' : 'text-[min(4.5vw,7.5vh)]'
        }`}
      >
        {name ?? '—'}
      </p>
      <div className="flex h-[11vh] items-center gap-[1.2vw]">
        {side.points.map((p) => (
          <span
            key={p.seq}
            className={`flex size-[min(8vw,10vh)] items-center justify-center rounded-full border-[0.5vw] text-[min(5vw,6.5vh)] font-black ${circle(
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

/** One row per position, red on the left and white on the right, like the paper sheet. */
function ScoreSheet({ team }: { team: TeamView }) {
  const name = (row: TeamView['rows'][number], side: Side) => (
    <span
      className={`min-w-0 leading-tight wrap-break-word ${side === 'white' ? 'text-right' : ''} ${
        isLong(row[side]?.name, 24) ? 'text-[0.85em]' : ''
      } ${row.result?.winner === side ? 'font-black' : 'text-neutral-400'}`}
    >
      {row[side]?.name ?? '—'}
    </span>
  );
  const marks = (row: TeamView['rows'][number], side: Side) => (
    <span
      className={`inline-flex items-center gap-[0.4vw] font-mono font-bold ${
        side === 'red' ? 'justify-end' : ''
      }`}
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
    <div className="flex min-h-0 flex-1 flex-col justify-center gap-[0.6vh] px-[2vw] py-[1vh] text-[min(2.2vw,3.6vh)]">
      {team.rows.map((row) => (
        <div
          key={row.index}
          className={`grid grid-cols-[1fr_9vw_11vw_9vw_1fr] items-center gap-[1vw] rounded-[0.5vw] px-[1vw] py-[0.4vh] ${
            row.active ? 'bg-amber-400/20 ring-2 ring-amber-400' : 'bg-neutral-900'
          }`}
        >
          {name(row, 'red')}
          {marks(row, 'red')}
          <span className="text-center leading-tight">
            <span className="block text-[0.7em] tracking-wider text-neutral-400 uppercase">
              {row.label}
            </span>
            <span className="font-bold text-amber-300">
              {row.endMark ?? (row.encho ? 'E…' : '')}
            </span>
          </span>
          {marks(row, 'white')}
          {name(row, 'white')}
        </div>
      ))}
    </div>
  );
}

/**
 * Only the match's first point is circled, as on a paper scoreboard. Later points keep a
 * transparent ring so every letter takes the same space.
 */
const circle = (first: boolean, onRed: boolean) =>
  first ? (onRed ? 'border-white' : 'border-black') : 'border-transparent';

function SidePanel({ side }: { side: SideView }) {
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
            className={`text-[min(2.6vw,4.5vh)] text-balance wrap-break-word ${red ? 'text-red-100' : 'text-neutral-600'}`}
          >
            {side.competitor.dojo}
          </p>
        )}
      </div>
      <div className="flex h-[16vh] items-center gap-[1.5vw]">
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

function NextLine({ next }: { next: MatchSummary }) {
  return (
    <p className="text-[2.5vw] text-neutral-300">
      Next{next.matchNumber !== null && ` · Match ${next.matchNumber}`}
      {next.roundLabel && ` · ${next.roundLabel}`}:{' '}
      <span className="font-semibold text-red-400">{next.red?.name ?? 'TBD'}</span>
      {' vs '}
      <span className="font-semibold text-white">{next.white?.name ?? 'TBD'}</span>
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
