import {
  courtLetter,
  bracketSize,
  layoutKnockout,
  type AdminMatchDto,
  type BracketDto,
  type CourtInfo,
  type DivisionDto,
  type EntryDto,
  type KnockoutLayout,
  type PlayerDto,
  type SeedingMode,
  type TeamDto,
} from '@kendo/shared';
import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { MatchEditor } from './MatchEditor.js';
import { ReportButtons } from './ReportButtons.js';
import { CreatePool, PoolTable } from './Pools.js';
import {
  Button,
  Card,
  Empty,
  ErrorText,
  Field,
  inputBaseClass,
  inputClass,
  useAction,
} from './ui.js';

/** Entrants, seeding and the bracket for one division at a time. */
export function BracketsTab({
  divisions,
  players,
  teams,
  matches,
  courts,
  version,
}: {
  divisions: DivisionDto[];
  players: PlayerDto[];
  teams: TeamDto[];
  matches: AdminMatchDto[];
  courts: CourtInfo[];
  version: number;
}) {
  const [divisionId, setDivisionId] = useState<number | null>(null);
  const [blankSheets, setBlankSheets] = useState(false);
  const selected = divisions.find((d) => d.id === divisionId) ?? divisions[0] ?? null;

  if (!selected) return <Empty>Create a division first (Divisions tab).</Empty>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm">
          <Field label="Division">
            <select
              className={inputClass}
              value={selected.id}
              onChange={(e) => setDivisionId(Number(e.target.value))}
            >
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.entryCount} entrant{d.entryCount === 1 ? '' : 's'})
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ReportButtons divisionId={selected.id} label="Report" />
        <ReportButtons
          divisionId={selected.id}
          path="score-sheets"
          label="Score sheets"
          query={blankSheets ? '?blank=1' : ''}
        >
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-emerald-500"
              checked={blankSheets}
              onChange={(e) => setBlankSheets(e.target.checked)}
            />
            Blank
          </label>
        </ReportButtons>
      </div>
      <DivisionBracket
        key={selected.id}
        division={selected}
        players={players}
        teams={teams}
        courts={courts}
        handMade={matches.filter((m) => m.divisionId === selected.id && m.bracketId === null)}
        version={version}
      />
    </div>
  );
}

function DivisionBracket({
  division,
  players,
  teams,
  courts,
  handMade,
  version,
}: {
  division: DivisionDto;
  players: PlayerDto[];
  teams: TeamDto[];
  courts: CourtInfo[];
  /** Matches made on the Matches or Teams page rather than by generating a bracket. */
  handMade: AdminMatchDto[];
  version: number;
}) {
  const [entries, setEntries] = useState<EntryDto[]>([]);
  const [bracket, setBracket] = useState<BracketDto | null>(null);
  const [editing, setEditing] = useState<AdminMatchDto | null>(null);
  // Until the admin picks one, show the mode the current bracket was drawn with.
  const [chosenMode, setChosenMode] = useState<SeedingMode | null>(null);
  const load = useAction();
  const runLoad = load.run;

  // Refetch whenever the admin data refreshes (any change anywhere).
  useEffect(() => {
    void runLoad(async () => {
      const [e, b] = await Promise.all([
        api<EntryDto[]>('GET', `/api/divisions/${division.id}/entries`),
        api<BracketDto | null>('GET', `/api/divisions/${division.id}/bracket`),
      ]);
      setEntries(e);
      setBracket(b);
    });
  }, [division.id, version, runLoad]);

  const mode: SeedingMode = chosenMode ?? bracket?.seedingMode ?? 'manual';

  // Keep an open editor pointed at fresh data.
  const editingFresh = editing
    ? ([...(bracket?.rounds.flatMap((r) => r.matches) ?? []), ...handMade].find(
        (m) => m.id === editing.id,
      ) ?? editing)
    : null;
  const editor = editingFresh && (
    <MatchEditor match={editingFresh} onClose={() => setEditing(null)} />
  );

  const team = division.format === 'team';
  const divisionTeams = teams.filter((t) => t.divisionId === division.id);
  const poolCount = new Set(handMade.map((m) => m.pool).filter((p) => p !== null)).size;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(18rem,24rem)_1fr]">
      <div className="flex min-w-0 flex-col gap-4">
        <EntrantsCard
          division={division}
          entries={entries}
          players={players}
          locked={bracket !== null}
          mode={mode}
        />
        {team && (
          <Card
            title="Add a pool"
            subtitle="A round robin: every team in the pool fights every other. Ranked by match points (win 2, hikiwake 1), then bout wins, then ippon. A pool match level on wins and ippon may end in hikiwake."
          >
            {divisionTeams.length < 3 ? (
              <Empty>A pool needs at least 3 teams.</Empty>
            ) : (
              <CreatePool
                key={poolCount}
                division={division}
                teams={divisionTeams}
                courts={courts}
                nextName={`Pool ${String.fromCharCode(65 + poolCount)}`}
              />
            )}
          </Card>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Card
          title={bracket ? `Bracket · ${bracket.size} places` : 'Bracket'}
          actions={
            <BracketActions
              division={division}
              bracket={bracket}
              entryCount={entries.length}
              mode={mode}
              onModeChange={setChosenMode}
            />
          }
        >
          <ErrorText error={load.error} />
          {bracket?.entriesChanged && (
            <p className="mb-3 rounded-lg bg-amber-500/15 p-2 text-sm text-amber-200">
              Entrants have changed since this bracket was made.
              {bracket.started
                ? ' Play has started, so it cannot be redrawn.'
                : ' Regenerate it to include them.'}
            </p>
          )}
          {bracket ? (
            <BracketView bracket={bracket} onSelect={setEditing} />
          ) : (
            <Empty>
              {team
                ? 'No bracket yet. Add at least two teams on the Teams page, choose how to draw it, then generate it.'
                : 'No bracket yet. Add at least two entrants, choose how to draw it, then generate it.'}
            </Empty>
          )}
        </Card>
        <HandMadeMatches
          title={team ? 'Matches made by hand' : 'Matches made on the Matches page'}
          matches={handMade}
          teams={teams}
          onSelect={setEditing}
        />
      </div>
      {editor}
    </div>
  );
}

/**
 * Matches made by hand, drawn as a bracket when their results show who goes on to which
 * match, and pools with their tables.
 */
function HandMadeMatches({
  title,
  matches,
  teams,
  empty,
  onSelect,
}: {
  title: string;
  matches: AdminMatchDto[];
  teams: TeamDto[];
  empty?: string;
  onSelect: (m: AdminMatchDto) => void;
}) {
  const knockout = useMemo(() => matches.filter((m) => m.pool === null), [matches]);
  const layout = useMemo(() => layoutKnockout(knockout), [knockout]);
  const pools = useMemo(() => {
    const byName = new Map<string, AdminMatchDto[]>();
    for (const m of matches) {
      if (m.pool !== null) byName.set(m.pool, [...(byName.get(m.pool) ?? []), m]);
    }
    return [...byName];
  }, [matches]);

  if (matches.length === 0) return empty ? <Empty>{empty}</Empty> : null;
  return (
    <>
      {knockout.length > 0 && (
        <Card
          title={title}
          subtitle={
            layout
              ? 'A match leads to the next match its winner fights in. On the Matches page, set a side to "Winner of #N" (or "Loser of #N" for a fight for 3rd place) and the team moves on by itself.'
              : 'These matches are not a knockout (someone fights again after losing or a draw), so they are listed in order.'
          }
        >
          {layout ? (
            <KnockoutView layout={layout} onSelect={onSelect} />
          ) : (
            <MatchGrid matches={knockout} onSelect={onSelect} />
          )}
        </Card>
      )}
      {pools.map(([name, ms]) => (
        <Card key={name} title={name}>
          <div className="flex flex-col gap-4">
            <PoolTable name="Standings" teams={teams} matches={ms} />
            <MatchGrid matches={ms} onSelect={onSelect} />
          </div>
        </Card>
      ))}
    </>
  );
}

function MatchGrid({
  matches,
  onSelect,
}: {
  matches: AdminMatchDto[];
  onSelect: (m: AdminMatchDto) => void;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
      {[...matches]
        .sort((a, b) => (a.matchNumber ?? 0) - (b.matchNumber ?? 0))
        .map((m) => (
          <BracketMatch key={m.id} match={m} onSelect={onSelect} />
        ))}
    </div>
  );
}

function BracketActions({
  division,
  bracket,
  entryCount,
  mode,
  onModeChange,
}: {
  division: DivisionDto;
  bracket: BracketDto | null;
  entryCount: number;
  mode: SeedingMode;
  onModeChange: (mode: SeedingMode) => void;
}) {
  const act = useAction();
  if (bracket?.started) {
    return <span className="text-sm text-neutral-400">Play has started; the draw is locked.</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        className={`${inputBaseClass} min-h-9 text-sm`}
        aria-label="Seeding"
        value={mode}
        onChange={(e) => onModeChange(e.target.value as SeedingMode)}
      >
        <option value="manual">Use seeds (others random)</option>
        <option value="positions">Draw order (I place everyone)</option>
        <option value="random">Random draw</option>
      </select>
      <Button
        size="sm"
        tone="primary"
        disabled={act.pending || entryCount < 2}
        onClick={() => {
          if (
            bracket &&
            !window.confirm('Redraw the bracket? Its current matches will be replaced.')
          )
            return;
          void act.run(() => api('POST', `/api/divisions/${division.id}/bracket`, { mode }));
        }}
      >
        {bracket ? 'Regenerate' : 'Generate bracket'}
      </Button>
      {bracket && (
        <Button
          size="sm"
          tone="ghost"
          disabled={act.pending}
          onClick={() =>
            window.confirm('Delete this bracket and its matches?') &&
            act.run(() => api('DELETE', `/api/divisions/${division.id}/bracket`))
          }
        >
          Delete
        </Button>
      )}
      <ErrorText error={act.error} />
    </div>
  );
}

function EntrantsCard({
  division,
  entries,
  players,
  locked,
  mode,
}: {
  division: DivisionDto;
  entries: EntryDto[];
  players: PlayerDto[];
  locked: boolean;
  mode: SeedingMode;
}) {
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [seedDraft, setSeedDraft] = useState<Record<number, string>>({});
  const add = useAction();
  const seeds = useAction();
  const remove = useAction();

  const entered = useMemo(() => new Set(entries.map((e) => e.playerId)), [entries]);
  const candidates = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return players
      .filter((p) => !entered.has(p.id))
      .filter((p) => !q || `${p.name} ${p.dojo}`.toLowerCase().includes(q));
  }, [players, entered, filter]);

  const team = division.format === 'team';
  const who = team ? 'team' : 'player';
  const positions = mode === 'positions';
  const places = bracketSize(Math.max(entries.length, 2));
  const byes = places - entries.length;
  // In draw order, list players in their saved chart order so the list reads like the chart.
  const shown = positions
    ? [...entries].sort((a, b) => (a.seed ?? Infinity) - (b.seed ?? Infinity))
    : entries;
  const noun = positions ? 'position' : 'seed';

  const seedValue = (e: EntryDto) => seedDraft[e.id] ?? (e.seed === null ? '' : String(e.seed));
  const seedsDirty = entries.some((e) => seedValue(e) !== (e.seed === null ? '' : String(e.seed)));

  return (
    <Card title={`${team ? 'Teams' : 'Entrants'} (${entries.length})`}>
      <div className="flex flex-col gap-4">
        {entries.length === 0 ? (
          <Empty>
            {team
              ? `No teams in ${division.name} yet. Add them on the Teams page.`
              : `No one is entered in ${division.name} yet.`}
          </Empty>
        ) : (
          <>
            <p className="text-xs font-semibold tracking-widest text-neutral-400 uppercase">
              {positions
                ? `Position · ${team ? 'Team' : 'Player'}`
                : mode === 'random'
                  ? `Seed (unused for a random draw) · ${team ? 'Team' : 'Player'}`
                  : `Seed · ${team ? 'Team' : 'Player'}`}
            </p>
            <ul className="-mt-3 divide-y divide-neutral-800">
              {shown.map((e) => (
                <li key={e.id} className="flex items-center gap-2 py-1.5">
                  <input
                    className={`${inputBaseClass} min-h-9 w-16 shrink-0 text-center`}
                    inputMode="numeric"
                    aria-label={`${positions ? 'Position' : 'Seed'} for ${e.name}`}
                    placeholder="–"
                    value={seedValue(e)}
                    onChange={(ev) => setSeedDraft({ ...seedDraft, [e.id]: ev.target.value })}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold wrap-break-word">{e.name}</p>
                    <p className="text-xs wrap-break-word text-neutral-400">{e.dojo}</p>
                  </div>
                  {!team && (
                    <Button
                      size="sm"
                      tone="ghost"
                      title={
                        e.matchCount > 0
                          ? 'In a match; delete the bracket first'
                          : `Remove ${e.name} from ${division.name}`
                      }
                      disabled={remove.pending || e.matchCount > 0}
                      onClick={() =>
                        remove.run(() =>
                          api('DELETE', `/api/divisions/${division.id}/entries/${e.id}`),
                        )
                      }
                    >
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <ErrorText error={remove.error ?? seeds.error} />
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                disabled={seeds.pending || !seedsDirty}
                onClick={async () => {
                  const ok = await seeds.run(() =>
                    api('PUT', `/api/divisions/${division.id}/seeds`, {
                      seeds: entries.map((e) => {
                        const v = seedValue(e).trim();
                        return { entryId: e.id, seed: v === '' ? null : Number(v) };
                      }),
                    }),
                  );
                  if (ok) setSeedDraft({});
                }}
              >
                Save {noun}s
              </Button>
              <span className="text-xs text-neutral-500">
                {positions
                  ? `Type each ${who}'s place on the chart, top to bottom (1–${places}): 1 fights 2, 3 fights 4, and so on. ${byes > 0 ? `Leave ${byes} number${byes > 1 ? 's' : ''} unused for bye${byes > 1 ? 's' : ''}, never both numbers of a pair.` : 'Every place is used, so there are no byes.'}`
                  : `Seed 1 is the strongest. Unseeded ${who}s are drawn at random.`}
                {locked && ` Regenerate the bracket to apply new ${noun}s.`}
              </span>
            </div>
          </>
        )}

        {team ? (
          <p className="border-t border-neutral-800 pt-3 text-sm text-neutral-400">
            Every team in {division.name} goes into the draw. Add or change teams on the{' '}
            <a href="#teams" className="font-semibold text-emerald-300 hover:underline">
              Teams page
            </a>
            .
          </p>
        ) : (
          <div className="flex flex-col gap-2 border-t border-neutral-800 pt-3">
            <h3 className="font-semibold">Add players</h3>
            <input
              className={inputClass}
              placeholder="Search name or dojo"
              aria-label="Search players to add"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {candidates.length === 0 ? (
              <p className="text-sm text-neutral-500">
                {players.length === 0
                  ? 'Register players first.'
                  : 'Everyone shown is already entered.'}
              </p>
            ) : (
              <ul className="max-h-64 overflow-y-auto rounded-lg border border-neutral-800">
                {candidates.map((p) => (
                  <li key={p.id}>
                    <label className="flex min-h-10 cursor-pointer items-center gap-3 px-3 hover:bg-neutral-800">
                      <input
                        type="checkbox"
                        className="size-5"
                        checked={picked.has(p.id)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(p.id);
                          else next.delete(p.id);
                          setPicked(next);
                        }}
                      />
                      <span className="min-w-0 flex-1 wrap-break-word">{p.name}</span>
                      <span className="min-w-0 text-right text-xs wrap-break-word text-neutral-400">
                        {p.dojo}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <ErrorText error={add.error} />
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={candidates.length === 0}
                onClick={() => setPicked(new Set(candidates.map((p) => p.id)))}
              >
                Select all shown
              </Button>
              <Button
                size="sm"
                tone="primary"
                disabled={add.pending || picked.size === 0}
                onClick={async () => {
                  const ok = await add.run(() =>
                    api('POST', `/api/divisions/${division.id}/entries`, {
                      playerIds: [...picked],
                    }),
                  );
                  if (ok) setPicked(new Set());
                }}
              >
                Add {picked.size || ''} to {division.name}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Rounds as columns, matches spaced so each lines up between the two that feed it. */
export function BracketView({
  bracket,
  onSelect,
}: {
  bracket: BracketDto;
  onSelect: (m: AdminMatchDto) => void;
}) {
  const layout: KnockoutLayout<AdminMatchDto> = {
    rounds: bracket.rounds.map((r) => ({
      round: r.round,
      label: r.label,
      cells: r.matches.map((m) => ({ slot: m.slot ?? 0, match: m, feeders: [null, null] })),
    })),
    losers: [],
  };
  return <KnockoutView layout={layout} onSelect={onSelect} />;
}

function KnockoutView({
  layout,
  onSelect,
}: {
  layout: KnockoutLayout<AdminMatchDto>;
  onSelect: (m: AdminMatchDto) => void;
}) {
  const firstRound = 2 ** (layout.rounds.length - 1);
  return (
    <div className="overflow-x-auto pb-2">
      <div
        className="grid gap-x-4"
        style={{
          gridTemplateColumns: `repeat(${layout.rounds.length}, minmax(13rem, 1fr))`,
          gridTemplateRows: `auto repeat(${firstRound}, minmax(4.5rem, auto))${layout.losers.length > 0 ? ' auto' : ''}`,
        }}
      >
        {layout.rounds.map((r, col) => (
          <h3
            key={r.round}
            className="pb-2 text-sm font-semibold text-neutral-400"
            style={{ gridColumn: col + 1, gridRow: 1 }}
          >
            {r.label}
          </h3>
        ))}
        {layout.rounds.map((r, col) => {
          const span = 2 ** col;
          return r.cells.map((c) => (
            <div
              key={c.match?.id ?? `${r.round}:${c.slot}`}
              className="flex items-center py-1"
              style={{ gridColumn: col + 1, gridRow: `${2 + c.slot * span} / span ${span}` }}
            >
              {c.match ? (
                <BracketMatch match={c.match} onSelect={onSelect} />
              ) : (
                <NotCreated feeders={c.feeders} />
              )}
            </div>
          ));
        })}
        {layout.losers.length > 0 && (
          <div
            className="flex flex-col gap-2 pt-4"
            style={{ gridColumn: layout.rounds.length, gridRow: 2 + firstRound }}
          >
            {layout.losers.map((m) => (
              <BracketMatch key={m.id} match={m} onSelect={onSelect} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A place in a hand-made bracket whose match has not been created yet. */
function NotCreated({ feeders }: { feeders: [AdminMatchDto | null, AdminMatchDto | null] }) {
  const line = (f: AdminMatchDto | null) => {
    const winner = f?.status === 'completed' && f.winnerSide ? f[f.winnerSide] : null;
    return (
      <div className="flex items-center gap-2 px-2 py-1">
        <span className="size-2 rounded-full bg-neutral-700" />
        <span
          className={`flex-1 truncate ${winner ? '' : 'text-neutral-500'}`}
          title={winner?.name}
        >
          {winner?.name ?? (f?.matchNumber != null ? `Winner of #${f.matchNumber}` : 'TBD')}
        </span>
      </div>
    );
  };
  return (
    <div className="w-full rounded-lg border border-dashed border-neutral-700 text-sm">
      <div className="border-b border-neutral-800 px-2 py-0.5 text-xs text-neutral-500">
        Not created yet
      </div>
      {line(feeders[0])}
      {line(feeders[1])}
    </div>
  );
}

function BracketMatch({
  match: m,
  onSelect,
}: {
  match: AdminMatchDto;
  onSelect: (m: AdminMatchDto) => void;
}) {
  const bye = m.resultType === 'bye';
  const line = (side: 'red' | 'white') => {
    const c = m[side];
    const won = m.status === 'completed' && m.winnerSide === side;
    return (
      <div className={`flex items-center gap-2 px-2 py-1 ${won ? 'font-bold' : ''}`}>
        <span className={`size-2 rounded-full ${side === 'red' ? 'bg-aka' : 'bg-neutral-200'}`} />
        <span className={`flex-1 truncate ${c ? '' : 'text-neutral-500'}`} title={c?.name}>
          {c?.name ??
            (bye
              ? 'bye'
              : m.from[side]
                ? `${m.from[side].loser ? 'Loser' : 'Winner'} of #${m.from[side].matchNumber ?? m.from[side].id}`
                : 'TBD')}
        </span>
        {won && !bye && <span className="text-amber-400">✓</span>}
      </div>
    );
  };
  const status = bye
    ? 'Bye'
    : m.status === 'completed'
      ? 'Done'
      : m.status === 'in_progress'
        ? `On court ${m.courtNumber !== null ? courtLetter(m.courtNumber) : ''}`
        : m.courtNumber !== null
          ? `Court ${courtLetter(m.courtNumber)}`
          : 'No court';

  return (
    <button
      type="button"
      disabled={bye}
      aria-label={`${m.matchNumber !== null ? `Match ${m.matchNumber}: ` : ''}${m.red?.name ?? (bye ? 'bye' : 'TBD')} vs ${m.white?.name ?? (bye ? 'bye' : 'TBD')}, ${status}`}
      onClick={() => onSelect(m)}
      className={`w-full rounded-lg border text-left text-sm ${
        m.status === 'in_progress'
          ? 'border-emerald-500 bg-emerald-950/40'
          : bye
            ? 'border-dashed border-neutral-800 text-neutral-500'
            : 'border-neutral-700 bg-neutral-900 hover:border-neutral-500'
      }`}
    >
      <div className="flex justify-between border-b border-neutral-800 px-2 py-0.5 text-xs text-neutral-400">
        <span
          className="truncate"
          title={m.bracketId === null && m.roundLabel ? m.roundLabel : undefined}
        >
          {m.matchNumber !== null ? `#${m.matchNumber}` : ''}
          {m.bracketId === null && m.roundLabel ? ` · ${m.roundLabel}` : ''}
        </span>
        <span className="shrink-0 pl-2">{status}</span>
      </div>
      {line('red')}
      {line('white')}
    </button>
  );
}
