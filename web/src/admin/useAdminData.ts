import type {
  AdminMatchDto,
  ClientToServerEvents,
  CourtBoardDto,
  DivisionDto,
  PlayerDto,
  ServerToClientEvents,
  TeamDto,
  TournamentDto,
} from '@kendo/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { api, storedPin } from './api.js';

export interface AdminData {
  tournament: TournamentDto | null;
  players: PlayerDto[];
  divisions: DivisionDto[];
  teams: TeamDto[];
  matches: AdminMatchDto[];
  board: CourtBoardDto[];
}

const EMPTY: AdminData = {
  tournament: null,
  players: [],
  divisions: [],
  teams: [],
  matches: [],
  board: [],
};

/**
 * Server data for the admin screens. Everything is refetched whenever the server says
 * something changed (from this screen, another admin, or an operator), so the admin view
 * never drifts from the server.
 */
export function useAdminData(enabled: boolean) {
  const [data, setData] = useState<AdminData>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  /** Increments after every refresh; lets panels with their own fetches follow along. */
  const [version, setVersion] = useState(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const reload = useCallback(async (): Promise<void> => {
    // Coalesce bursts of change notifications: while a fetch runs, later requests
    // collapse into one more fetch afterwards.
    if (inFlight.current) {
      again.current = true;
      return inFlight.current;
    }
    const fetchOnce = async () => {
      try {
        const tournament = await api<TournamentDto | null>('GET', '/api/tournament');
        if (!tournament) {
          setData({ ...EMPTY });
        } else {
          const [players, divisions, teams, matches, board] = await Promise.all([
            api<PlayerDto[]>('GET', '/api/players'),
            api<DivisionDto[]>('GET', '/api/divisions'),
            api<TeamDto[]>('GET', '/api/teams'),
            api<AdminMatchDto[]>('GET', '/api/matches'),
            api<CourtBoardDto[]>('GET', '/api/courts/board'),
          ]);
          setData({ tournament, players, divisions, teams, matches, board });
        }
        setLoadError(null);
        setLoaded(true);
        setVersion((v) => v + 1);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : 'Could not load data');
      }
    };
    const run = (async () => {
      do {
        again.current = false;
        await fetchOnce();
      } while (again.current);
    })();
    inFlight.current = run;
    try {
      await run;
    } finally {
      inFlight.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io();
    socket.on('connect', () => {
      setLive(true);
      void socket.emitWithAck('admin:join', { pin: storedPin() });
      void reload();
    });
    socket.on('disconnect', () => setLive(false));
    socket.on('admin:changed', () => void reload());
    return () => {
      socket.disconnect();
    };
  }, [enabled, reload]);

  return { data, loaded, loadError, live, reload, version };
}
