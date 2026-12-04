import { rulesConfigSchema } from '@kendo/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { divisions, players, tournaments } from '../db/schema.js';
import { notFound } from '../http/errors.js';
import type { PdfRenderer } from '../pdf/pdf-renderer.js';
import { renderDivisionReport, type DivisionReport } from '../pdf/report-template.js';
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

  html(divisionId: number): string {
    return renderDivisionReport(this.data(divisionId));
  }

  async pdfFile(divisionId: number): Promise<{ filename: string; pdf: Buffer }> {
    const data = this.data(divisionId);
    const pdf = await this.pdf.render(renderDivisionReport(data));
    const safe = (s: string) => s.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'report';
    return { filename: `${safe(data.tournamentName)} - ${safe(data.divisionName)}.pdf`, pdf };
  }

  private data(divisionId: number): DivisionReport {
    const d = this.db.select().from(divisions).where(eq(divisions.id, divisionId)).get();
    if (!d) throw notFound('Division');
    const t = this.db.select().from(tournaments).where(eq(tournaments.id, d.tournamentId)).get();
    return {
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
      matches: this.history.divisionHistory(divisionId),
      generatedAt: new Date(),
    };
  }
}
