import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiFailure, serverInfo, storedPin, storePin } from './api.js';
import {
  ArchiveIcon,
  BracketIcon,
  CloseIcon,
  CourtsIcon,
  DivisionsIcon,
  HistoryIcon,
  MatchesIcon,
  MenuIcon,
  PlayersIcon,
  SetupIcon,
  TeamsIcon,
  FlagIcon,
} from './icons.js';
import { ArchiveTab } from './ArchiveTab.js';
import { BracketsTab } from './BracketsTab.js';
import { CourtsTab } from './CourtsTab.js';
import { DivisionsTab } from './DivisionsTab.js';
import { HistoryTab } from './HistoryTab.js';
import { MatchesTab } from './MatchesTab.js';
import { PlayersTab } from './PlayersTab.js';
import { CreateTournamentForm, SetupTab } from './SetupTab.js';
import { ShimpanTab } from './ShimpanTab.js';
import { TeamsTab } from './TeamsTab.js';
import { Button, Card, ErrorText, Field, inputClass, PageHeader, useAction } from './ui.js';
import { useAdminData } from './useAdminData.js';

const TABS = [
  ['courts', 'Courts'],
  ['brackets', 'Brackets'],
  ['matches', 'Matches'],
  ['history', 'History'],
  ['players', 'Players'],
  ['teams', 'Teams'],
  ['shimpan', 'Shimpan'],
  ['divisions', 'Divisions'],
  ['setup', 'Setup'],
  ['archive', 'Archive'],
] as const satisfies readonly (readonly [string, string])[];
type Tab = (typeof TABS)[number][0];

/** '#players' → players; '#archive/12' → archive, viewing tournament 12. */
const routeFromHash = (): { tab: Tab; archiveId: number | null } => {
  const [first = '', second] = window.location.hash.slice(1).split('/');
  const tab = TABS.some(([id]) => id === first) ? (first as Tab) : 'courts';
  const archiveId = tab === 'archive' && second && /^\d+$/.test(second) ? Number(second) : null;
  return { tab, archiveId };
};

export function AdminScreen() {
  const [gate, setGate] = useState<'checking' | 'pin' | 'open'>('checking');

  useEffect(() => {
    let cancelled = false;
    serverInfo()
      .then(async ({ pinRequired }) => {
        if (!pinRequired) return 'open' as const;
        if (!storedPin()) return 'pin' as const;
        try {
          await api('POST', '/api/admin/check-pin');
          return 'open' as const;
        } catch {
          storePin(null);
          return 'pin' as const;
        }
      })
      .catch(() => 'open' as const) // server unreachable: let the data loader show the error
      .then((g) => !cancelled && setGate(g));
    return () => {
      cancelled = true;
    };
  }, []);

  if (gate === 'checking') return <p className="p-6 text-neutral-400">Loading…</p>;
  if (gate === 'pin') return <PinPrompt onUnlocked={() => setGate('open')} />;
  return <Admin />;
}

/** Sidebar sections, grouped by what the admin is doing. */
const NAV: { group: string; items: { id: Tab; icon: ReactNode }[] }[] = [
  {
    group: 'Run the event',
    items: [
      { id: 'courts', icon: <CourtsIcon /> },
      { id: 'brackets', icon: <BracketIcon /> },
      { id: 'matches', icon: <MatchesIcon /> },
    ],
  },
  {
    group: 'Prepare',
    items: [
      { id: 'players', icon: <PlayersIcon /> },
      { id: 'teams', icon: <TeamsIcon /> },
      { id: 'shimpan', icon: <FlagIcon /> },
      { id: 'divisions', icon: <DivisionsIcon /> },
    ],
  },
  {
    group: 'Records',
    items: [
      { id: 'history', icon: <HistoryIcon /> },
      { id: 'archive', icon: <ArchiveIcon /> },
    ],
  },
  { group: 'Tournament', items: [{ id: 'setup', icon: <SetupIcon /> }] },
];

const LABELS = Object.fromEntries(TABS) as Record<Tab, string>;

const PAGES: Record<Tab, { title: string; description: string }> = {
  courts: {
    title: 'Courts',
    description:
      "What each court is playing now and what's next. Reorder queues, move matches between courts, and open each court's screens.",
  },
  brackets: {
    title: 'Brackets',
    description:
      'Entrants, seeding, the draw and team pools for each division. Click a match to edit it.',
  },
  matches: {
    title: 'Matches',
    description: 'Every match in this tournament. Create one-off matches or edit any match.',
  },
  history: {
    title: 'History',
    description: 'Results, scores and the full log of every match. Export to CSV for Excel.',
  },
  players: {
    title: 'Players',
    description: 'Register players by hand, or import a list from a CSV file or spreadsheet.',
  },
  teams: {
    title: 'Teams',
    description: 'Teams and their rosters (senpo to taisho) for each team division.',
  },
  shimpan: {
    title: 'Shimpan',
    description:
      "The shimpan-cho, who can referee, and each court's pool of shimpan. Set a single match's shimpan from its match editor or the operator screen.",
  },
  divisions: {
    title: 'Divisions',
    description:
      'Rules for each category: individual or team, match time, points to win, hansoku and encho.',
  },
  setup: {
    title: 'Tournament setup',
    description:
      'Name and number of courts, links for court screens, and starting a new tournament.',
  },
  archive: {
    title: 'Archive',
    description: 'Every tournament run on this laptop. View past results, reopen or delete.',
  },
};

function Admin() {
  const { data, loaded, loadError, live, version } = useAdminData(true);
  const [route, setRoute] = useState(routeFromHash);
  const [menuOpen, setMenuOpen] = useState(false);
  const { tab, archiveId } = route;

  useEffect(() => {
    const onHash = () => {
      setRoute(routeFromHash());
      setMenuOpen(false);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const t = data.tournament;
  const unassigned = data.matches.filter(
    (m) => m.courtId === null && (m.status === 'scheduled' || m.status === 'on_deck'),
  );
  const page = PAGES[tab];

  const nav = t ? <SideNav current={tab} /> : null;

  return (
    <div className="flex min-h-full bg-neutral-950 text-neutral-50">
      {/* Sidebar on wide screens */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-neutral-800 bg-neutral-900/70 lg:flex">
        <Brand name={t?.name ?? null} />
        <div className="flex-1 overflow-y-auto px-3 py-4">{nav}</div>
        <LiveStatus live={live} />
      </aside>

      {/* Slide-in menu on tablets and phones */}
      {menuOpen && (
        <div className="fixed inset-0 z-30 lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/60"
            onClick={() => setMenuOpen(false)}
          />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col border-r border-neutral-800 bg-neutral-900">
            <div className="flex items-start justify-between">
              <Brand name={t?.name ?? null} />
              <button
                type="button"
                aria-label="Close menu"
                className="m-3 rounded-lg p-2 text-neutral-300 hover:bg-neutral-800"
                onClick={() => setMenuOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4">{nav}</div>
            <LiveStatus live={live} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar on tablets and phones */}
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-neutral-800 bg-neutral-950/95 px-4 py-3 backdrop-blur lg:hidden">
          {t && (
            <button
              type="button"
              aria-label="Open menu"
              className="rounded-lg p-2 text-neutral-200 ring-1 ring-neutral-700 hover:bg-neutral-800"
              onClick={() => setMenuOpen(true)}
            >
              <MenuIcon />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs wrap-break-word text-neutral-400">
              {t?.name ?? 'Kendo Scoreboard'}
            </p>
            <p className="truncate font-semibold">{t ? LABELS[tab] : 'Welcome'}</p>
          </div>
          <span
            className={`size-2.5 rounded-full ${live ? 'bg-emerald-400' : 'animate-pulse bg-amber-400'}`}
            role="status"
            aria-label={live ? 'Live' : 'Reconnecting'}
          />
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {loadError && (
            <div className="mb-4">
              <ErrorText error={loadError} />
            </div>
          )}
          {!loaded ? (
            <p className="text-neutral-400">Loading…</p>
          ) : !t ? (
            <div className="mx-auto mt-8 max-w-lg">
              <PageHeader
                title="Welcome to Kendo Scoreboard"
                description="Create your tournament to get started. You can add players, divisions and brackets next."
              />
              <Card title="Create your tournament">
                <CreateTournamentForm />
              </Card>
            </div>
          ) : (
            <>
              {!(tab === 'archive' && archiveId !== null) && (
                <PageHeader title={page.title} description={page.description} />
              )}
              {tab === 'archive' ? (
                <ArchiveTab version={version} openId={archiveId} />
              ) : tab === 'courts' ? (
                <CourtsTab
                  board={data.board}
                  courts={t.courts}
                  unassigned={unassigned}
                  matches={data.matches}
                />
              ) : tab === 'brackets' ? (
                <BracketsTab
                  divisions={data.divisions}
                  players={data.players}
                  teams={data.teams}
                  matches={data.matches}
                  courts={t.courts}
                  version={version}
                />
              ) : tab === 'matches' ? (
                <MatchesTab
                  matches={data.matches}
                  players={data.players}
                  teams={data.teams}
                  divisions={data.divisions}
                  courts={t.courts}
                />
              ) : tab === 'history' ? (
                <HistoryTab divisions={data.divisions} version={version} tournamentName={t.name} />
              ) : tab === 'players' ? (
                <PlayersTab players={data.players} version={version} />
              ) : tab === 'teams' ? (
                <TeamsTab divisions={data.divisions} players={data.players} teams={data.teams} />
              ) : tab === 'shimpan' ? (
                <ShimpanTab tournament={t} players={data.players} board={data.board} />
              ) : tab === 'divisions' ? (
                <DivisionsTab divisions={data.divisions} />
              ) : (
                <SetupTab key={t.id} tournament={t} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function Brand({ name }: { name: string | null }) {
  return (
    <a href="#courts" className="flex items-center gap-3 px-5 pt-5 pb-4">
      <img src="/logo-white.png" alt="" className="size-11 shrink-0 object-contain" />

      <span className="min-w-0">
        <span className="block text-xs font-medium tracking-wide text-neutral-400">
          Kendo Scoreboard
        </span>
        <span className="block font-semibold wrap-break-word text-white">{name ?? 'Admin'}</span>
      </span>
    </a>
  );
}

function SideNav({ current }: { current: Tab }) {
  return (
    <nav aria-label="Admin sections" className="flex flex-col gap-5">
      {NAV.map((g) => (
        <div key={g.group}>
          <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
            {g.group}
          </p>
          <ul className="flex flex-col gap-0.5">
            {g.items.map((item) => {
              const active = current === item.id;
              return (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    aria-current={active ? 'page' : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-500/25 ring-inset'
                        : 'text-neutral-300 hover:bg-neutral-800 hover:text-white'
                    }`}
                  >
                    <span className={active ? 'text-emerald-400' : 'text-neutral-500'}>
                      {item.icon}
                    </span>
                    {LABELS[item.id]}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function LiveStatus({ live }: { live: boolean }) {
  return (
    <div className="border-t border-neutral-800 px-5 py-3 text-sm" role="status">
      <span className="flex items-center gap-2">
        <span
          className={`size-2 rounded-full ${live ? 'bg-emerald-400' : 'animate-pulse bg-amber-400'}`}
        />
        <span className={live ? 'text-neutral-300' : 'text-amber-300'}>
          {live ? 'Live · updates instantly' : 'Reconnecting to the server…'}
        </span>
      </span>
    </div>
  );
}

function PinPrompt({ onUnlocked }: { onUnlocked: () => void }) {
  const [pin, setPin] = useState('');
  const check = useAction();
  return (
    <div className="mx-auto mt-16 max-w-sm p-4">
      <Card title="Admin PIN">
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            storePin(pin.trim());
            const ok = await check.run(async () => {
              try {
                await api('POST', '/api/admin/check-pin');
              } catch (err) {
                storePin(null);
                throw err instanceof ApiFailure && err.code === 'BAD_PIN'
                  ? new Error('Wrong PIN')
                  : err;
              }
            });
            if (ok) onUnlocked();
          }}
        >
          <Field label="Enter the admin PIN">
            <input
              className={inputClass}
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
            />
          </Field>
          <ErrorText error={check.error} />
          <Button type="submit" tone="primary" disabled={check.pending || !pin.trim()}>
            Unlock
          </Button>
        </form>
      </Card>
    </div>
  );
}
