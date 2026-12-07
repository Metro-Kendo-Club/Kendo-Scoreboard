import { z } from 'zod';
import { SEEDING_MODES, type SeedingMode } from '../bracket/bracket.js';
import { rulesConfigSchema, type RulesConfig } from '../domain/rules.js';
import {
  MATCH_FORMATS,
  SIDES,
  TEAM_SIZES,
  TECHNIQUES,
  type Lineup,
  type MatchFormat,
  type ResultType,
  type Side,
  type TeamSize,
} from '../domain/types.js';
import { shimpanIdsSchema, type Shimpan, type ShimpanPerson } from '../domain/shimpan.js';
import type { RosterTeam } from '../import/team-roster.js';
import type { MatchProgress, TeamTally } from '../reducer/selectors.js';
import type { CourtInfo, MatchSummary } from '../realtime/protocol.js';

export const MAX_COURTS = 12;

const id = z.number().int().positive();
const name = z.string().trim().min(1, 'Name is required').max(100);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const createTournamentSchema = z.object({
  name,
  courtCount: z.number().int().min(1).max(MAX_COURTS).default(4),
});
export type CreateTournament = z.input<typeof createTournamentSchema>;

export const updateTournamentSchema = z.object({
  name: name.optional(),
  courtCount: z.number().int().min(1).max(MAX_COURTS).optional(),
  /** The tournament's head referee, from its players; null clears it. */
  shimpanChoId: id.nullable().optional(),
});
export type UpdateTournament = z.input<typeof updateTournamentSchema>;

export const playerInputSchema = z.object({
  name,
  dojo: z.string().trim().max(100).default(''),
  rank: optionalText(20),
  notes: optionalText(500),
  /** Can be picked as a shimpan. Omitted on update leaves it as it was. */
  isShimpan: z.boolean().optional(),
});
export type PlayerInput = z.input<typeof playerInputSchema>;

export const createPlayerSchema = playerInputSchema.extend({
  /** Set after the admin has seen the duplicate warning and wants to add anyway. */
  allowDuplicate: z.boolean().default(false),
});
export type CreatePlayer = z.input<typeof createPlayerSchema>;

export const divisionInputSchema = z.object({
  name,
  format: z.enum(MATCH_FORMATS).default('individual'),
  /** Team divisions only: 5 (senpo to taisho) or 3 (senpo, chuken, taisho). */
  teamSize: z
    .union(TEAM_SIZES.map((n) => z.literal(n)) as [z.ZodLiteral<3>, z.ZodLiteral<5>])
    .default(5),
  rules: rulesConfigSchema,
});
export type DivisionInput = z.input<typeof divisionInputSchema>;

/** Paste of a team roster (Team, Senpo…Taisho) into a team division. */
export const teamRosterSchema = z.object({
  divisionId: id,
  text: z.string().max(200_000, 'The text is too large'),
  /** Name for teams given only as a number: "Team" makes "1" into "Team 1". */
  numberPrefix: z.string().trim().max(50).default('Team'),
});
export type TeamRosterInput = z.input<typeof teamRosterSchema>;

/** A team built by picking registered players. */
export const saveTeamSchema = z.object({
  divisionId: id,
  /** The team being edited; omitted to create a new one. */
  teamId: id.optional(),
  name: z.string().trim().min(1, 'Enter a team name').max(100),
  /** One entry per position, senpo first; null leaves that position empty. */
  playerIds: z
    .array(id.nullable())
    .max(5, 'A team has at most 5 players')
    .refine((ids) => ids.some((x) => x !== null), 'Choose at least one player')
    .refine((ids) => {
      const picked = ids.filter((x) => x !== null);
      return new Set(picked).size === picked.length;
    }, 'A player can only fill one position'),
});
export type SaveTeamInput = z.input<typeof saveTeamSchema>;

export interface TeamRosterPreviewDto {
  teams: (RosterTeam & { status: 'new' | 'update' })[];
  errors: { line: number; message: string }[];
}

export interface TeamRosterResultDto {
  teamsCreated: number;
  teamsUpdated: number;
  playersCreated: number;
}

export interface TeamMemberDto {
  /** Index into teamPositions(division's teamSize). */
  position: number;
  playerId: number;
  name: string;
  rank: string | null;
}

export interface TeamDto {
  id: number;
  name: string;
  divisionId: number;
  /** Roster in position order; empty positions are left out. */
  members: TeamMemberDto[];
  /** Matches the team is in; teams in matches cannot be deleted. */
  matchCount: number;
  /**
   * Matches the team has finished. Until it has finished one, it fights exactly as on its
   * team sheet: no swaps, substitutes or emptied positions.
   */
  finishedCount: number;
}

/** Encho settings for one match, overriding its division's (e.g. none in eliminations). */
export const enchoOverrideSchema = z.object({
  enchoEnabled: z.boolean(),
  enchoTimeMs: z
    .number()
    .int()
    .min(10_000)
    .max(60 * 60_000)
    .nullable(),
});
export type EnchoOverride = z.infer<typeof enchoOverrideSchema>;

/**
 * Players for an individual division, teams for a team division. A side can instead be
 * the winner (`redFromMatchId`) or loser (`redLoserOfMatchId`) of an earlier match,
 * filled in when that match ends.
 */
export const createMatchSchema = z
  .object({
    divisionId: id,
    redPlayerId: id.optional(),
    whitePlayerId: id.optional(),
    redTeamId: id.optional(),
    whiteTeamId: id.optional(),
    redFromMatchId: id.optional(),
    whiteFromMatchId: id.optional(),
    redLoserOfMatchId: id.optional(),
    whiteLoserOfMatchId: id.optional(),
    courtId: id.nullable().default(null),
    /** Stage label, e.g. "Semifinal A". */
    label: optionalText(50),
    encho: enchoOverrideSchema.nullable().default(null),
  })
  .refine(
    (m) =>
      (m.redPlayerId ?? m.redTeamId ?? m.redFromMatchId ?? m.redLoserOfMatchId) !== undefined &&
      (m.whitePlayerId ?? m.whiteTeamId ?? m.whiteFromMatchId ?? m.whiteLoserOfMatchId) !==
        undefined,
    { message: 'Choose both sides', path: ['whitePlayerId'] },
  )
  .refine(
    (m) =>
      (m.redPlayerId === undefined || m.redPlayerId !== m.whitePlayerId) &&
      (m.redTeamId === undefined || m.redTeamId !== m.whiteTeamId) &&
      (m.redFromMatchId === undefined || m.redFromMatchId !== m.whiteFromMatchId) &&
      (m.redLoserOfMatchId === undefined || m.redLoserOfMatchId !== m.whiteLoserOfMatchId),
    { message: 'A side cannot fight itself', path: ['whitePlayerId'] },
  );

/** A pool: every pairing of its teams is created as a team match. */
export const createPoolSchema = z.object({
  divisionId: id,
  name: z.string().trim().min(1, 'Name the pool').max(50),
  teamIds: z
    .array(id)
    .min(3, 'A pool needs at least 3 teams; for 2 teams create one match instead')
    .max(8, 'A pool can have at most 8 teams')
    .refine((ids) => new Set(ids).size === ids.length, 'Each team can be in the pool once'),
  courtId: id.nullable().default(null),
});
export type CreatePool = z.input<typeof createPoolSchema>;

/** A team match's lineup before it starts: a player id or null (empty) per position. */
export const setLineupSchema = z.object({
  red: z.array(id.nullable()).min(1).max(10),
  white: z.array(id.nullable()).min(1).max(10),
  /** Kept in the match history with the change. */
  note: z.string().trim().max(500).default(''),
});
export type SetLineup = z.input<typeof setLineupSchema>;
export type CreateMatch = z.input<typeof createMatchSchema>;

export const queueOrderSchema = z.object({ matchIds: z.array(id).max(1000) });
export type QueueOrder = z.input<typeof queueOrderSchema>;

export const assignCourtSchema = z.object({ courtId: id.nullable() });
export type AssignCourt = z.input<typeof assignCourtSchema>;

export const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

/** ?tournament=ID to read a past tournament; omitted means the current one. */
export const tournamentQuerySchema = z.object({
  tournament: z.coerce.number().int().positive().optional(),
});

export interface TournamentSummaryDto {
  id: number;
  name: string;
  createdAt: number;
  current: boolean;
  courtCount: number;
  playerCount: number;
  divisionCount: number;
  /** Real matches (no byes). */
  matchCount: number;
  completedCount: number;
}
export const entryParamSchema = z.object({
  id: z.coerce.number().int().positive(),
  entryId: z.coerce.number().int().positive(),
});

export const importCsvSchema = z.object({
  /** Raw CSV (or tab-separated) text. */
  csv: z.string().max(1_000_000, 'The file is too large'),
});
export type ImportCsv = z.input<typeof importCsvSchema>;

export interface ImportResultDto {
  created: number;
  enrolled: number;
  skipped: number;
  divisionsCreated: number;
  /** Already registered players whose rank the file changed. */
  ranksUpdated: number;
}

export const addEntriesSchema = z.object({ playerIds: z.array(id).min(1).max(1000) });
export type AddEntries = z.input<typeof addEntriesSchema>;

export const seedsSchema = z.object({
  seeds: z.array(z.object({ entryId: id, seed: z.number().int().min(1).max(1000).nullable() })),
});
export type Seeds = z.input<typeof seedsSchema>;

export const generateBracketSchema = z.object({ mode: z.enum(SEEDING_MODES) });
export type GenerateBracket = z.input<typeof generateBracketSchema>;

/** Change who fights in a match that has not started. */
export const setPlayersSchema = z
  .object({
    redEntryId: id.nullable(),
    whiteEntryId: id.nullable(),
    note: z.string().trim().max(500).default(''),
  })
  .refine((v) => v.redEntryId === null || v.redEntryId !== v.whiteEntryId, {
    message: 'Red and white must be different',
    path: ['whiteEntryId'],
  });
export type SetPlayers = z.input<typeof setPlayersSchema>;

/** Set or correct a match result. */
export const setResultSchema = z.object({
  winner: z.enum(['red', 'white']),
  reason: z.string().trim().min(1, 'A reason is required').max(500),
});
export type SetResult = z.input<typeof setResultSchema>;

/**
 * Correct one bout of a finished match: remove points or hansoku by their seq, add
 * missed ones, or say how it ended. `dryRun` previews the corrected score and result without saving.
 */
export const correctScoreSchema = z.object({
  boutIndex: z.number().int().min(0).max(10),
  remove: z.array(id).max(50).default([]),
  add: z
    .array(z.object({ side: z.enum(SIDES), mark: z.enum([...TECHNIQUES, 'hansoku']) }))
    .max(20)
    .default([]),
  /** Who wins when the corrected score no longer decides the match. */
  winner: z.enum(SIDES).nullable().default(null),
  /** The point really scored first: one on the bout by seq, or one of `add` by index. */
  first: z
    .union([z.object({ seq: id }), z.object({ added: z.number().int().min(0).max(19) })])
    .nullable()
    .default(null),
  /** How the bout ended, when that is corrected too; a hantei names its winner. */
  ending: z
    .union([
      z.object({ type: z.enum(['score', 'encho', 'hikiwake']) }),
      z.object({ type: z.literal('decision'), winner: z.enum(SIDES) }),
    ])
    .nullable()
    .default(null),
  /** Required to save; kept in the match history. */
  reason: z.string().trim().max(500).default(''),
  dryRun: z.boolean().default(false),
});
export type CorrectScore = z.input<typeof correctScoreSchema>;

/** A match's shimpan. */
export const setShimpanSchema = shimpanIdsSchema.extend({
  /** Kept in the match history with the change (matches only). */
  note: z.string().trim().max(500).default(''),
});
export type SetShimpan = z.input<typeof setShimpanSchema>;

/** A match's stage label, e.g. "Semifinal A"; empty clears it. */
export const setLabelSchema = z.object({
  label: optionalText(50),
  /** Kept in the match history with the change. */
  note: z.string().trim().max(500).default(''),
});
export type SetLabel = z.input<typeof setLabelSchema>;

export const setRecordedBySchema = z.object({
  /** Who kept the score sheet; empty clears it. */
  name: z.string().trim().max(100),
});

/** Preset reasons offered by the operator and admin "Return to queue" forms. */
export const RETURN_TO_QUEUE_REASONS = ['Loaded by mistake', 'Player not ready', 'Wrong lineup'];

export const returnToQueueSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required').max(500),
});

export interface EntryDto {
  /** The division entry, or in a team division the team. */
  id: number;
  /** Null for a team. */
  playerId: number | null;
  name: string;
  dojo: string;
  seed: number | null;
  /** Matches this entry is in; entries in matches cannot be removed. */
  matchCount: number;
}

export interface BracketDto {
  size: number;
  seedingMode: SeedingMode;
  generatedAt: number;
  rounds: { round: number; label: string; matches: AdminMatchDto[] }[];
  /** Entrants added or removed since the bracket was generated. */
  entriesChanged: boolean;
  /** Whether any match has been played, which blocks regenerating. */
  started: boolean;
}

export interface TournamentDto {
  id: number;
  name: string;
  createdAt: number;
  /** The tournament the courts are running now (the newest one). */
  current: boolean;
  courts: CourtInfo[];
  /** Whether an admin PIN is required for changes. */
  pinRequired: boolean;
  /** The head referee of the tournament. */
  shimpanCho: ShimpanPerson | null;
}

export interface PlayerDto {
  id: number;
  name: string;
  dojo: string;
  rank: string | null;
  notes: string | null;
  /** Can be picked as a shimpan (whether or not they also compete). */
  isShimpan: boolean;
  /** Numbers of the courts whose shimpan pool they are in. */
  shimpanCourts: number[];
  /** Matches the player appears in; players in matches cannot be deleted. */
  matchCount: number;
}

export interface DivisionDto {
  id: number;
  name: string;
  format: MatchFormat;
  teamSize: TeamSize;
  rules: RulesConfig;
  matchCount: number;
  entryCount: number;
  hasBracket: boolean;
}

export interface AdminMatchDto extends MatchSummary {
  /** Team matches: who fights each position. */
  lineup: Lineup | null;
  shimpan: Shimpan | null;
  /** The stage label an admin gave the match, e.g. "Semifinal A"; null when none. */
  label: string | null;
  /** Who kept the score sheet, as an admin noted it; null when nobody is noted. */
  recordedBy: string | null;
  /** Encho settings for this match when they differ from the division's. */
  encho: EnchoOverride | null;
  divisionId: number | null;
  bracketId: number | null;
  slot: number | null;
  /** Whether events exist (it has been loaded on a court). */
  started: boolean;
  courtId: number | null;
  courtNumber: number | null;
  queuePosition: number | null;
  winnerSide: Side | null;
  resultType: ResultType | null;
  completedAt: number | null;
  /** Pool (round-robin) the match belongs to, e.g. "Pool A". */
  pool: string | null;
  /** Team matches that have been played: bout wins and ippon per team. */
  teamTally: Record<Side, TeamTally> | null;
  /** The match this one's winner goes on to, if any. */
  nextMatchId: number | null;
  /** The match this one's loser goes on to, if any, e.g. a fight for 3rd place. */
  loserNextMatchId: number | null;
  /** For each side, the earlier match whose winner (or loser, `loser: true`) fills it. */
  from: Record<Side, { id: number; matchNumber: number | null; loser: boolean } | null>;
}

export interface CourtBoardDto {
  court: CourtInfo;
  /** The shimpan assigned to this court, offered first when picking its matches' shimpan. */
  shimpanPool: ShimpanPerson[];
  current: { match: MatchSummary; progress: MatchProgress; outcomeText: string | null } | null;
  queue: MatchSummary[];
}

/** Shape of every API error response. */
export interface ApiError {
  ok: false;
  error: { code: string; message: string; existing?: PlayerDto };
}
