import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_RULES,
  decide,
  projectMatch,
  type MatchCommand,
  type MatchState,
} from '@kendo/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from './client.js';
import { appendMatchEvents, hasCommand, loadMatchEvents } from './event-store.js';
import { courts, matchEvents, matches, tournaments } from './schema.js';

let dir: string;
let dbPath: string;
let db: Db;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kendo-db-'));
  dbPath = join(dir, 'test.db');
  db = openDb(dbPath);
});

afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

function seedMatch(): { matchId: number; courtId: number } {
  const t = db.insert(tournaments).values({ name: 'Nationals' }).returning().get();
  const c = db.insert(courts).values({ tournamentId: t.id, number: 1 }).returning().get();
  const m = db.insert(matches).values({ tournamentId: t.id, courtId: c.id }).returning().get();
  return { matchId: m.id, courtId: c.id };
}

/** Mirrors what the match service will do: load → decide → append. */
function command(matchId: number, cmd: MatchCommand, now: number, clientCmdId: string): MatchState {
  const state = projectMatch(loadMatchEvents(db, matchId));
  const result = decide(state, cmd, now);
  if (!result.ok) throw new Error(result.error.code);
  return appendMatchEvents(db, matchId, result.events, { courtId: 1, clientCmdId });
}

describe('database', () => {
  it('applies migrations to a fresh file in WAL mode with foreign keys on', () => {
    expect(db.$client.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
    const tables = db.$client
      .prepare(
        "select name from sqlite_master where type = 'table' and name not like '\\_%' escape '\\' and name not like 'sqlite%'",
      )
      .all()
      .map((r) => (r as { name: string }).name)
      .sort();
    expect(tables).toEqual([
      'backups',
      'brackets',
      'courts',
      'division_entries',
      'divisions',
      'match_events',
      'matches',
      'players',
      'team_members',
      'teams',
      'tournaments',
    ]);
  });

  it('creates the indexes the brief asks for', () => {
    const indexes = db.$client
      .prepare("select name from sqlite_master where type = 'index' and name not like 'sqlite%'")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(indexes).toEqual(
      expect.arrayContaining([
        'matches_division_idx',
        'matches_court_queue_idx',
        'matches_status_idx',
        'match_events_match_seq_uq',
        'division_entries_division_idx',
      ]),
    );
  });

  it('re-running migrations on an existing database is a no-op', () => {
    db.insert(tournaments).values({ name: 'Kept' }).run();
    db.$client.close();
    db = openDb(dbPath);
    expect(
      db
        .select()
        .from(tournaments)
        .all()
        .map((t) => t.name),
    ).toEqual(['Kept']);
  });

  it('appends events, caches the projection, and replays identically after reopening', () => {
    const { matchId } = seedMatch();
    command(matchId, { type: 'load', rules: DEFAULT_RULES, courtId: 1 }, 1_000, 'cmd-load-0001');
    command(matchId, { type: 'startTimer' }, 2_000, 'cmd-start-001');
    command(matchId, { type: 'hansoku', side: 'red' }, 5_000, 'cmd-hans-0001');
    command(matchId, { type: 'hansoku', side: 'red' }, 6_000, 'cmd-hans-0002');
    const state = command(matchId, { type: 'undo' }, 7_000, 'cmd-undo-0001');

    expect(state.bouts[0]!.hansoku.red).toBe(1);
    expect(state.bouts[0]!.points).toHaveLength(0);

    const row = db.select().from(matches).where(eq(matches.id, matchId)).get()!;
    expect(JSON.parse(row.stateJson!)).toEqual(state);
    expect(row.lastSeq).toBe(state.lastSeq);

    // Simulate a server restart: reopen the file and rebuild from the log alone.
    db.$client.close();
    db = openDb(dbPath);
    expect(projectMatch(loadMatchEvents(db, matchId))).toEqual(state);
  });

  it('stores derived events with their cause and every event with its command id', () => {
    const { matchId } = seedMatch();
    command(matchId, { type: 'load', rules: DEFAULT_RULES, courtId: 1 }, 1_000, 'cmd-load-0001');
    command(matchId, { type: 'hansoku', side: 'white' }, 2_000, 'cmd-hans-0001');
    command(matchId, { type: 'hansoku', side: 'white' }, 3_000, 'cmd-hans-0002');
    const rows = db.select().from(matchEvents).where(eq(matchEvents.matchId, matchId)).all();
    const derived = rows.find((r) => r.type === 'hansoku_point')!;
    expect(derived.causedBySeq).toBe(3);
    expect(derived.clientCmdId).toBe('cmd-hans-0002');
    expect(hasCommand(db, matchId, 'cmd-hans-0002')).toBe(true);
    expect(hasCommand(db, matchId, 'cmd-never-sent')).toBe(false);
  });

  it('rejects a batch decided against a stale state and leaves nothing behind', () => {
    const { matchId } = seedMatch();
    command(matchId, { type: 'load', rules: DEFAULT_RULES, courtId: 1 }, 1_000, 'cmd-load-0001');
    const stale = projectMatch(loadMatchEvents(db, matchId));

    command(matchId, { type: 'score', side: 'red', technique: 'men' }, 2_000, 'cmd-score-001');

    // A second command decided against the old state reuses seq 2 and must fail atomically.
    const late = decide(stale, { type: 'hansoku', side: 'red' }, 2_500);
    if (!late.ok) throw new Error('expected events');
    expect(() =>
      appendMatchEvents(db, matchId, late.events, { courtId: 1, clientCmdId: 'cmd-late-0001' }),
    ).toThrow(/UNIQUE/);
    expect(loadMatchEvents(db, matchId).map((e) => e.type)).toEqual([
      'match_loaded',
      'point_scored',
    ]);
    expect(hasCommand(db, matchId, 'cmd-late-0001')).toBe(false);
  });

  it('rolls back the whole batch if any event fails to insert', () => {
    const { matchId } = seedMatch();
    command(matchId, { type: 'load', rules: DEFAULT_RULES, courtId: 1 }, 1_000, 'cmd-load-0001');
    const state = projectMatch(loadMatchEvents(db, matchId));
    const r = decide(state, { type: 'hansoku', side: 'red' }, 2_000);
    if (!r.ok) throw new Error('expected events');
    // Duplicate the first event so the second insert collides on seq.
    expect(() =>
      appendMatchEvents(db, matchId, [r.events[0]!, r.events[0]!], {
        courtId: 1,
        clientCmdId: 'cmd-dup-00001',
      }),
    ).toThrow();
    expect(loadMatchEvents(db, matchId)).toHaveLength(1);
  });
});
