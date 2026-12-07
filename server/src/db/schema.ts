import { MATCH_FORMATS, MATCH_STATUSES, RESULT_TYPES, SEEDING_MODES, SIDES } from '@kendo/shared';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

/** All timestamps are epoch milliseconds (server clock). */
const createdAt = () =>
  integer('created_at')
    .notNull()
    .$defaultFn(() => Date.now());

export const tournaments = sqliteTable('tournaments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  eventDate: text('event_date'),
  courtCount: integer('court_count').notNull().default(4),
  /** Display preferences, e.g. point symbols (Latin letters or kanji). */
  settingsJson: text('settings_json').notNull().default('{}'),
  createdAt: createdAt(),
  /** When it was created or last reopened; the most recent one is the current tournament. */
  activatedAt: integer('activated_at').notNull().default(0),
  /** The head referee: one of the tournament's players. */
  shimpanChoId: integer('shimpan_cho_id').references((): AnySQLiteColumn => players.id, {
    onDelete: 'set null',
  }),
});

export const courts = sqliteTable(
  'courts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tournamentId: integer('tournament_id')
      .notNull()
      .references(() => tournaments.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    name: text('name'),
    currentMatchId: integer('current_match_id').references((): AnySQLiteColumn => matches.id, {
      onDelete: 'set null',
    }),
    /** The court's shimpan pool: a JSON array of player ids (see parseShimpanPool). */
    shimpanPoolJson: text('shimpan_json'),
  },
  (t) => [uniqueIndex('courts_tournament_number_uq').on(t.tournamentId, t.number)],
);

export const divisions = sqliteTable(
  'divisions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tournamentId: integer('tournament_id')
      .notNull()
      .references(() => tournaments.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Individual (player vs player) or team (team vs team) matches. */
    format: text('format', { enum: MATCH_FORMATS }).notNull().default('individual'),
    /** Team divisions: 5 or 3 people per team. */
    teamSize: integer('team_size').notNull().default(5),
    /** RulesConfig as JSON, validated with rulesConfigSchema on read. */
    rulesJson: text('rules_json').notNull(),
    status: text('status', { enum: ['setup', 'bracket_generated', 'in_progress', 'completed'] })
      .notNull()
      .default('setup'),
    createdAt: createdAt(),
  },
  (t) => [index('divisions_tournament_idx').on(t.tournamentId)],
);

export const players = sqliteTable(
  'players',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tournamentId: integer('tournament_id')
      .notNull()
      .references(() => tournaments.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    dojo: text('dojo').notNull().default(''),
    rank: text('rank'),
    notes: text('notes'),
    /** Can be picked as a shimpan, whether or not they also compete. */
    isShimpan: integer('is_shimpan', { mode: 'boolean' }).notNull().default(false),
    /** Lower-cased, accent- and whitespace-normalized "name|dojo" for duplicate detection. */
    normalizedKey: text('normalized_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('players_tournament_key_idx').on(t.tournamentId, t.normalizedKey)],
);

/** A player competing in an individual division. Team divisions use `teams` instead. */
export const divisionEntries = sqliteTable(
  'division_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    divisionId: integer('division_id')
      .notNull()
      .references(() => divisions.id, { onDelete: 'cascade' }),
    playerId: integer('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    seed: integer('seed'),
    withdrawn: integer('withdrawn', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    index('division_entries_division_idx').on(t.divisionId),
    uniqueIndex('division_entries_division_player_uq').on(t.divisionId, t.playerId),
  ],
);

/** A team in a team division. */
export const teams = sqliteTable(
  'teams',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    divisionId: integer('division_id')
      .notNull()
      .references(() => divisions.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Seed, or place in the draw order, when the division's bracket is generated. */
    seed: integer('seed'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('teams_division_name_uq').on(t.divisionId, t.name)],
);

/** A team's roster. `position` is the default fighting order (index into teamPositions(teamSize)). */
export const teamMembers = sqliteTable(
  'team_members',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    playerId: integer('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
  },
  (t) => [
    uniqueIndex('team_members_team_position_uq').on(t.teamId, t.position),
    index('team_members_player_idx').on(t.playerId),
  ],
);

export const brackets = sqliteTable('brackets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  divisionId: integer('division_id')
    .notNull()
    .unique()
    .references(() => divisions.id, { onDelete: 'cascade' }),
  /** Power of two. */
  size: integer('size').notNull(),
  seedingMode: text('seeding_mode', { enum: SEEDING_MODES }).notNull(),
  generatedAt: integer('generated_at').notNull(),
});

export const matches = sqliteTable(
  'matches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tournamentId: integer('tournament_id')
      .notNull()
      .references(() => tournaments.id, { onDelete: 'cascade' }),
    divisionId: integer('division_id').references(() => divisions.id, { onDelete: 'cascade' }),
    bracketId: integer('bracket_id').references(() => brackets.id, { onDelete: 'cascade' }),
    /** 1 = first round. */
    round: integer('round'),
    /** Position within the round, 0-based. */
    slot: integer('slot'),
    format: text('format', { enum: MATCH_FORMATS }).notNull().default('individual'),
    redEntryId: integer('red_entry_id').references(() => divisionEntries.id),
    whiteEntryId: integer('white_entry_id').references(() => divisionEntries.id),
    /** Team matches only, in place of the entry ids. */
    redTeamId: integer('red_team_id').references(() => teams.id),
    whiteTeamId: integer('white_team_id').references(() => teams.id),
    /** Team matches: player ids per position, `{ red: (id|null)[], white: (id|null)[] }`. */
    lineupJson: text('lineup_json'),
    /** One-off matches: a stage label such as "Semifinal A", shown on every screen. */
    label: text('label'),
    /** Pool (round-robin) matches: the pool's name. Team draws are allowed in pools. */
    pool: text('pool'),
    /**
     * The match's shushin and fukushin (ShimpanIds). Kept on the row rather than in the
     * projected state, which a return to the queue clears. Changes are logged as events.
     */
    shimpanJson: text('shimpan_json'),
    /** Who kept the score sheet for this match, as an admin noted it; shown on the report. */
    recordedBy: text('recorded_by'),
    /** Encho settings that override the division's for this match, e.g. per stage. */
    rulesOverrideJson: text('rules_override_json'),
    /** Where the winner goes. */
    nextMatchId: integer('next_match_id').references((): AnySQLiteColumn => matches.id),
    nextSide: text('next_side', { enum: SIDES }),
    /** Where the loser goes, e.g. a fight for 3rd place. */
    loserNextMatchId: integer('loser_next_match_id').references((): AnySQLiteColumn => matches.id),
    loserNextSide: text('loser_next_side', { enum: SIDES }),
    courtId: integer('court_id').references(() => courts.id, { onDelete: 'set null' }),
    queuePosition: integer('queue_position'),
    status: text('status', { enum: MATCH_STATUSES }).notNull().default('scheduled'),
    winnerSide: text('winner_side', { enum: SIDES }),
    resultType: text('result_type', { enum: RESULT_TYPES }),
    /** Human-facing number shown on the display. */
    matchNumber: integer('match_number'),
    /** Cached projection of match_events; always rebuildable from the log. */
    stateJson: text('state_json'),
    lastSeq: integer('last_seq').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: integer('updated_at')
      .notNull()
      .$defaultFn(() => Date.now()),
    completedAt: integer('completed_at'),
  },
  (t) => [
    index('matches_division_idx').on(t.divisionId),
    index('matches_court_queue_idx').on(t.courtId, t.status, t.queuePosition),
    index('matches_status_idx').on(t.status),
    index('matches_next_idx').on(t.nextMatchId),
  ],
);

/** Append-only event log. Rows are never updated or deleted; undo appends `event_undone`. */
export const matchEvents = sqliteTable(
  'match_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    matchId: integer('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    courtId: integer('court_id'),
    seq: integer('seq').notNull(),
    boutIndex: integer('bout_index').notNull().default(0),
    type: text('type').notNull(),
    payloadJson: text('payload_json').notNull(),
    causedBySeq: integer('caused_by_seq'),
    /** Idempotency key from the operator's command; null for server-generated events. */
    clientCmdId: text('client_cmd_id'),
    at: integer('at').notNull(),
  },
  (t) => [
    uniqueIndex('match_events_match_seq_uq').on(t.matchId, t.seq),
    index('match_events_cmd_idx').on(t.clientCmdId),
    index('match_events_court_idx').on(t.courtId),
  ],
);

export const backups = sqliteTable('backups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  path: text('path').notNull(),
  createdAt: createdAt(),
  sizeBytes: integer('size_bytes'),
  ok: integer('ok', { mode: 'boolean' }).notNull(),
  error: text('error'),
});
