import { rulesConfigSchema, type MatchFormat, type TeamSize } from '@kendo/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { divisions, players, tournaments } from '../db/schema.js';
import { notFound } from '../http/errors.js';
import type { PdfRenderer } from '../pdf/pdf-renderer.js';
import { renderDivisionReport, type DivisionReport } from '../pdf/report-template.js';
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

  html(divisionId: number): string {
    return renderDivisionReport(this.data(divisionId));
  }

  async pdfFile(divisionId: number): Promise<{ filename: string; pdf: Buffer }> {
    const data = this.data(divisionId);
    const pdf = await this.pdf.render(renderDivisionReport(data));
    return { filename: `${fileStem(data)}.pdf`, pdf };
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
      matches: this.history.divisionHistory(divisionId),
      generatedAt: new Date(),
    };
  }
}

const safe = (s: string) => s.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'report';
const fileStem = (d: DivisionReport) => `${safe(d.tournamentName)} - ${safe(d.divisionName)}`;
