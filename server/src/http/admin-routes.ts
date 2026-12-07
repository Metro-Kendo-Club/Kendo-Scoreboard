import { timingSafeEqual } from 'node:crypto';
import {
  entryParamSchema,
  idParamSchema,
  setLineupSchema,
  setShimpanSchema,
  setLabelSchema,
  setRecordedBySchema,
  setPlayersSchema,
  returnToQueueSchema,
  setResultSchema,
  correctScoreSchema,
  tournamentQuerySchema,
  type Ack,
} from '@kendo/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AdminService } from '../services/admin-service.js';
import type { BracketService } from '../services/bracket-service.js';
import type { HistoryService } from '../services/history-service.js';
import type { ImportService } from '../services/import-service.js';
import type { MatchService } from '../services/match-service.js';
import type { ReportService } from '../services/report-service.js';
import type { TeamService } from '../services/team-service.js';
import { HttpError, parse } from './errors.js';

export const PIN_HEADER = 'x-admin-pin';

export function pinMatches(expected: string | null, given: unknown): boolean {
  if (expected === null) return true;
  if (typeof given !== 'string') return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

const idOf = (req: FastifyRequest) => parse(idParamSchema, req.params).id;
const ok = <T>(data: T) => ({ ok: true as const, data });

/**
 * Admin REST API. Reads are open (so displays and spectators on the LAN never need a
 * PIN); every change requires the admin PIN when one is configured.
 */
export interface AdminServices {
  admin: AdminService;
  brackets: BracketService;
  imports: ImportService;
  teams: TeamService;
  matches: MatchService;
  history: HistoryService;
  reports: ReportService;
}

/** Match-service results are Acks; turn failures into HTTP errors. */
function unwrap<T>(res: Ack<T>) {
  if (!res.ok) {
    const status =
      res.error.code === 'MATCH_NOT_FOUND' ? 404 : res.error.code === 'VALIDATION' ? 400 : 409;
    throw new HttpError(status, res.error.code, res.error.message);
  }
  return ok(res.data ?? null);
}

export function registerAdminRoutes(
  app: FastifyInstance,
  { admin, brackets, imports, teams, matches, history, reports }: AdminServices,
  adminPin: string | null,
): void {
  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/') || req.method === 'GET' || req.method === 'HEAD') return;
    if (!pinMatches(adminPin, req.headers[PIN_HEADER])) {
      throw new HttpError(401, 'BAD_PIN', 'Admin PIN required');
    }
  });

  app.post('/api/admin/check-pin', async () => ok(true));

  const tournamentOf = (req: FastifyRequest) => parse(tournamentQuerySchema, req.query).tournament;
  app.get('/api/tournaments', async () => ok(admin.listTournaments()));
  app.post('/api/tournaments/:id/reopen', async (req) => ok(admin.reopenTournament(idOf(req))));
  app.delete('/api/tournaments/:id', async (req) => {
    admin.deleteTournament(idOf(req));
    return ok(null);
  });
  app.get('/api/tournament', async (req) => {
    const id = tournamentOf(req);
    const t = admin.tournament(id);
    if (id !== undefined && !t) throw new HttpError(404, 'NOT_FOUND', 'Tournament not found');
    return ok(t);
  });
  app.post('/api/tournament', async (req) => ok(admin.createTournament(req.body)));
  app.patch('/api/tournament', async (req) => ok(admin.updateTournament(req.body)));
  app.get('/api/courts/board', async () => ok(admin.courtBoard()));
  app.put('/api/courts/:id/shimpan', async (req) => {
    admin.setCourtShimpanPool(idOf(req), req.body);
    return ok(null);
  });
  app.put('/api/courts/:id/queue', async (req) => {
    admin.reorderQueue(idOf(req), req.body);
    return ok(null);
  });

  app.get('/api/players', async (req) => ok(admin.listPlayers(tournamentOf(req))));
  app.post('/api/players', async (req) => ok(admin.createPlayer(req.body)));
  app.put('/api/players/:id', async (req) => ok(admin.updatePlayer(idOf(req), req.body)));
  app.delete('/api/players/:id', async (req) => {
    admin.deletePlayer(idOf(req));
    return ok(null);
  });

  app.get('/api/divisions', async (req) => ok(admin.listDivisions(tournamentOf(req))));
  app.post('/api/divisions', async (req) => ok(admin.createDivision(req.body)));
  app.put('/api/divisions/:id', async (req) => ok(admin.updateDivision(idOf(req), req.body)));
  app.delete('/api/divisions/:id', async (req) => {
    admin.deleteDivision(idOf(req));
    return ok(null);
  });

  app.get('/api/matches', async () => ok(admin.listMatches()));
  app.post('/api/matches', async (req) => ok(admin.createMatch(req.body)));
  app.post('/api/pools', async (req) => ok(admin.createPool(req.body)));
  app.post('/api/matches/:id/court', async (req) => ok(admin.assignCourt(idOf(req), req.body)));
  app.delete('/api/matches/:id', async (req) => {
    admin.deleteMatch(idOf(req));
    return ok(null);
  });
  app.put('/api/matches/:id/players', async (req) => {
    const input = parse(setPlayersSchema, req.body);
    return unwrap(
      matches.adminSetPlayers(idOf(req), input.redEntryId, input.whiteEntryId, input.note),
    );
  });
  app.put('/api/matches/:id/lineup', async (req) => {
    const input = parse(setLineupSchema, req.body);
    unwrap(matches.adminSetLineup(idOf(req), input, input.note));
    return ok(admin.getMatch(idOf(req)));
  });
  app.put('/api/matches/:id/shimpan', async (req) => {
    const { note, ...ids } = parse(setShimpanSchema, req.body);
    unwrap(matches.setShimpan(idOf(req), ids, 'admin', note));
    return ok(admin.getMatch(idOf(req)));
  });
  app.put('/api/matches/:id/label', async (req) => {
    const input = parse(setLabelSchema, req.body);
    unwrap(matches.adminSetLabel(idOf(req), input.label, input.note));
    return ok(admin.getMatch(idOf(req)));
  });
  app.put('/api/matches/:id/recorded-by', async (req) =>
    ok(admin.setRecordedBy(idOf(req), parse(setRecordedBySchema, req.body).name)),
  );
  app.post('/api/matches/:id/return-to-queue', async (req) => {
    const input = parse(returnToQueueSchema, req.body);
    return unwrap(matches.adminReturnToQueue(idOf(req), input.reason));
  });
  app.get('/api/matches/:id/score-log', async (req) => ok(history.scoreLog(idOf(req))));
  app.post('/api/matches/:id/score-correction', async (req) =>
    unwrap(matches.adminCorrectScore(idOf(req), parse(correctScoreSchema, req.body))),
  );
  app.put('/api/matches/:id/result', async (req) => {
    const input = parse(setResultSchema, req.body);
    return unwrap(matches.adminSetResult(idOf(req), input.winner, input.reason));
  });

  app.get('/api/teams', async (req) => ok(teams.listTeams(tournamentOf(req))));
  app.post('/api/teams/roster/preview', async (req) => ok(teams.previewRoster(req.body)));
  app.post('/api/teams/roster/commit', async (req) => ok(teams.commitRoster(req.body)));
  app.post('/api/teams', async (req) => ok(teams.saveTeam(req.body)));
  app.delete('/api/teams/:id', async (req) => {
    teams.deleteTeam(idOf(req));
    return ok(null);
  });

  app.post('/api/players/import/preview', async (req) => ok(imports.preview(req.body)));
  app.post('/api/players/import/commit', async (req) => ok(imports.commit(req.body)));

  app.get('/api/divisions/:id/entries', async (req) => ok(brackets.listEntries(idOf(req))));
  app.post('/api/divisions/:id/entries', async (req) =>
    ok(brackets.addEntries(idOf(req), req.body)),
  );
  app.delete('/api/divisions/:id/entries/:entryId', async (req) => {
    const p = parse(entryParamSchema, req.params);
    brackets.removeEntry(p.id, p.entryId);
    return ok(null);
  });
  app.put('/api/divisions/:id/seeds', async (req) => ok(brackets.setSeeds(idOf(req), req.body)));
  app.get('/api/divisions/:id/bracket', async (req) => ok(brackets.getBracket(idOf(req))));
  app.post('/api/divisions/:id/bracket', async (req) => ok(brackets.generate(idOf(req), req.body)));
  app.delete('/api/divisions/:id/bracket', async (req) => {
    brackets.deleteBracket(idOf(req));
    return ok(null);
  });

  app.get('/api/history', async (req) => {
    const id = tournamentOf(req);
    if (id !== undefined && !admin.tournament(id)) {
      throw new HttpError(404, 'NOT_FOUND', 'Tournament not found');
    }
    return ok(history.tournamentHistory(id));
  });
  app.get('/api/players/:id/history', async (req) => ok(history.playerHistory(idOf(req))));
  app.get('/api/matches/:id/log', async (req) => ok(history.matchLog(idOf(req))));

  // Printable report (also the fallback when no browser is available for PDFs); ?final=1
  // leaves out what changed after each match started.
  const finalOf = (req: { query: unknown }) => (req.query as { final?: string }).final === '1';
  app.get('/api/divisions/:id/report', async (req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(reports.html(idOf(req), finalOf(req))),
  );
  app.get('/api/divisions/:id/report.pdf', async (req, reply) => {
    const { filename, pdf } = await reports.pdfFile(idOf(req), finalOf(req));
    return reply
      .type('application/pdf')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
      .send(pdf);
  });
  // Paper score sheets for the matches not played yet, or blank ones with ?blank=1.
  const blankOf = (req: { query: unknown }) => (req.query as { blank?: string }).blank === '1';
  app.get('/api/divisions/:id/score-sheets', async (req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(reports.sheetsHtml(idOf(req), blankOf(req))),
  );
  app.get('/api/divisions/:id/score-sheets.pdf', async (req, reply) => {
    const { filename, pdf } = await reports.sheetsPdfFile(idOf(req), blankOf(req));
    return reply
      .type('application/pdf')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
      .send(pdf);
  });
}
