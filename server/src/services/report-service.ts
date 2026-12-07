import {
  matchChanges,
  rulesConfigSchema,
  type MatchHistoryDto,
  type MatchFormat,
  type TeamSize,
} from '@kendo/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { loadMatchEvents } from '../db/event-store.js';
import { divisionEntries, divisions, players, tournaments } from '../db/schema.js';
import { notFound } from '../http/errors.js';
import type { PdfRenderer } from '../pdf/pdf-renderer.js';
import {
  renderDivisionReport,
  type DivisionReport,
  type ReportMatch,
} from '../pdf/report-template.js';
import { renderScoreSheets } from '../pdf/score-sheets.js';
import type { BracketService } from './bracket-service.js';
import type { HistoryService } from './history-service.js';

/** Per-division bracket and results report, as printable HTML or PDF. */
export class ReportService {
  constructor(
    private readonly db: Db,
    private readonly brackets: BracketService,
    private readonly history: HistoryService,
    private readonly pdf: PdfRenderer,
  ) {}

  /** `final`: only the final results, without what changed after each match started. */
  html(divisionId: number, final: boolean): string {
    return renderDivisionReport({ ...this.data(divisionId), final });
  }

  async pdfFile(divisionId: number, final: boolean): Promise<{ filename: string; pdf: Buffer }> {
    const data = this.data(divisionId);
    const pdf = await this.pdf.render(renderDivisionReport({ ...data, final }));
    return { filename: `${fileStem(data)}${final ? ' - final results' : ''}.pdf`, pdf };
  }

  /** Paper score sheets for the matches not played yet, a backup for the courts. */
  sheetsHtml(divisionId: number, blank: boolean): string {
    return renderScoreSheets({ ...this.data(divisionId), blank });
  }

  async sheetsPdfFile(
    divisionId: number,
    blank: boolean,
  ): Promise<{ filename: string; pdf: Buffer }> {
    const data = this.data(divisionId);
    const pdf = await this.pdf.render(renderScoreSheets({ ...data, blank }));
    return { filename: `${fileStem(data)} - ${blank ? 'blank ' : ''}score sheets.pdf`, pdf };
  }

  private data(divisionId: number): DivisionReport & { teamSize: TeamSize; format: MatchFormat } {
    const d = this.db.select().from(divisions).where(eq(divisions.id, divisionId)).get();
    if (!d) throw notFound('Division');
    const t = this.db.select().from(tournaments).where(eq(tournaments.id, d.tournamentId)).get();
    return {
      teamSize: d.teamSize as TeamSize,
      format: d.format,
      tournamentName: t?.name ?? '',
      shimpanCho: t?.shimpanChoId
        ? (this.db
            .select({
              playerId: players.id,
              name: players.name,
              dojo: players.dojo,
              rank: players.rank,
            })
            .from(players)
            .where(eq(players.id, t.shimpanChoId))
            .get() ?? null)
        : null,
      divisionName: d.name,
      rules: rulesConfigSchema.parse(JSON.parse(d.rulesJson)),
      bracket: this.brackets.getBracket(divisionId),
      matches: this.withChanges(d.tournamentId, this.history.divisionHistory(divisionId)),
      generatedAt: new Date(),
    };
  }

  /** Each started match with how its latest record differs from what was recorded on court. */
  private withChanges(tournamentId: number, list: MatchHistoryDto[]): ReportMatch[] {
    const people = new Map(
      this.db
        .select({ id: players.id, name: players.name })
        .from(players)
        .where(eq(players.tournamentId, tournamentId))
        .all()
        .map((p) => [p.id, p.name]),
    );
    const entries = new Map(
      this.db
        .select({ id: divisionEntries.id, playerId: divisionEntries.playerId })
        .from(divisionEntries)
        .all()
        .map((e) => [e.id, e.playerId]),
    );
    const ctx = {
      personName: (id: number) => people.get(id) ?? null,
      entryName: (id: number) => {
        const p = entries.get(id);
        return p != null ? (people.get(p) ?? null) : null;
      },
    };
    return list.map((m) =>
      m.started ? { ...m, changes: matchChanges(loadMatchEvents(this.db, m.id), ctx) } : m,
    );
  }
}

const safe = (s: string) => s.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'report';
const fileStem = (d: DivisionReport) => `${safe(d.tournamentName)} - ${safe(d.divisionName)}`;
