import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import { openDb, type Db } from './db/client.js';
import { courts } from './db/schema.js';
import { registerAdminRoutes } from './http/admin-routes.js';
import { HttpError } from './http/errors.js';
import { ADMIN_ROOM, broadcastCourt, registerSockets, type IoServer } from './realtime/sockets.js';
import { AdminService } from './services/admin-service.js';
import { findBrowser, PdfRenderer } from './pdf/pdf-renderer.js';
import { BracketService } from './services/bracket-service.js';
import { HistoryService } from './services/history-service.js';
import { ImportService } from './services/import-service.js';
import { TeamService } from './services/team-service.js';
import { currentTournamentId } from './services/court-queries.js';
import { MatchService } from './services/match-service.js';
import { ReportService } from './services/report-service.js';

export interface AppOptions {
  dbPath: string;
  webDistDir?: string;
  logger?: boolean;
  /** When set, admin changes require this PIN. */
  adminPin?: string | null;
  /** Browser used for PDF export; null disables it, undefined auto-detects. */
  browserPath?: string | null;
}

export interface App {
  fastify: FastifyInstance;
  io: IoServer;
  db: Db;
  matches: MatchService;
  admin: AdminService;
  close: () => Promise<void>;
}

/** Client-side routes served by the SPA's index.html. */
const SPA_ROUTE = /^\/(admin|court\/\d+\/(operator|display))(\/|$)/;

export async function createApp(opts: AppOptions): Promise<App> {
  // Per-request logs would bury real problems on venue day; errors are still logged.
  const fastify = Fastify({
    logger: opts.logger ?? false,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  });
  const db = openDb(opts.dbPath);
  const adminPin = opts.adminPin ? opts.adminPin : null;

  const io: IoServer = new Server(fastify.server, {
    // Displays may sit on flaky Wi-Fi; detect dead links within ~10 s.
    pingInterval: 5_000,
    pingTimeout: 5_000,
  });

  const notifyAdmins = () => io.to(ADMIN_ROOM).emit('admin:changed');

  /** Refresh the given court screens (all if omitted) and nudge admin screens. */
  const notifyChange = (courtIds?: number[]) => {
    for (const id of courtIds ?? allCourtIds(db)) broadcastCourt(io, db, id);
    notifyAdmins();
  };

  const matches = new MatchService(db, {
    onCourtChanged: (courtId) => notifyChange(courtId === null ? [] : [courtId]),
    log: fastify.log,
  });

  const admin = new AdminService(db, {
    pinRequired: adminPin !== null,
    // Court ids change with a new tournament or court count; screens must rejoin.
    onCourtsChanged: () => io.emit('court:rejoin'),
    onChanged: notifyChange,
  });

  registerSockets(io, db, matches, fastify.log, adminPin, admin);

  fastify.setErrorHandler((err: FastifyError | HttpError, _req, reply) => {
    if (err instanceof HttpError) {
      return reply
        .code(err.status)
        .send({ ok: false, error: { code: err.code, message: err.message, ...err.extra } });
    }
    // Malformed JSON and similar client errors carry a 4xx status from Fastify.
    if (err.statusCode !== undefined && err.statusCode < 500) {
      return reply
        .code(err.statusCode)
        .send({ ok: false, error: { code: 'VALIDATION', message: err.message } });
    }
    fastify.log.error(err);
    return reply
      .code(500)
      .send({ ok: false, error: { code: 'INTERNAL', message: 'Server error; please retry' } });
  });

  fastify.get('/api/health', async () => ({
    ok: true,
    serverNow: Date.now(),
    pinRequired: adminPin !== null,
  }));
  const brackets = new BracketService(db, { onChanged: notifyChange });
  const imports = new ImportService(db, () => notifyChange([]));
  const teams = new TeamService(
    db,
    () => notifyChange([]),
    (teamId, before) => matches.followTeamSheet(teamId, before),
  );
  const history = new HistoryService(db);
  const pdf = new PdfRenderer(opts.browserPath === undefined ? findBrowser() : opts.browserPath);
  const reports = new ReportService(db, brackets, history, pdf);
  registerAdminRoutes(
    fastify,
    { admin, brackets, imports, teams, matches, history, reports },
    adminPin,
  );

  const hasWeb = opts.webDistDir !== undefined && existsSync(join(opts.webDistDir, 'index.html'));
  if (hasWeb && opts.webDistDir) {
    // Serve files dynamically (wildcard) so a rebuilt web app works without a restart.
    // index.html is never cached, so screens pick up new builds on reload; hashed assets can be.
    await fastify.register(fastifyStatic, {
      root: opts.webDistDir,
      // @fastify/static 10 passes the Fastify reply here.
      setHeaders: (reply: { header: (k: string, v: string) => unknown }, path: string) => {
        if (path.endsWith('.html')) reply.header('cache-control', 'no-cache');
      },
    });
  }
  fastify.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (hasWeb && req.method === 'GET' && (path === '/' || SPA_ROUTE.test(path))) {
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    return reply.code(404).send({ ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  });

  // Drop websocket clients before Fastify closes the HTTP server, or open upgrades keep it alive.
  fastify.addHook('preClose', async () => {
    matches.dispose();
    io.disconnectSockets(true);
    io.engine.close();
  });
  fastify.addHook('onClose', async () => {
    await pdf.close();
    db.$client.close();
  });

  matches.recoverTimers();

  return { fastify, io, db, matches, admin, close: () => fastify.close() };
}

function allCourtIds(db: Db): number[] {
  const tournamentId = currentTournamentId(db);
  if (tournamentId === null) return [];
  return db
    .select({ id: courts.id })
    .from(courts)
    .where(eq(courts.tournamentId, tournamentId))
    .all()
    .map((c) => c.id);
}
