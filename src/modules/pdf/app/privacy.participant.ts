import { Inject, Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { EraseContext, ErasePhase, ExportEntry, PersonalDataParticipant } from '../../../platform/privacy/index.js';
import { OBJECT_STORE, pdfKey, type ObjectStore } from '../../../platform/storage/index.js';

interface ArtifactRow { id: string; tenant_id: string; week_version_id: string; status: string; file_name: string | null; pages: number | null; generated_at: Date | null; created_at: Date }

/**
 * Participante de dados pessoais do módulo `pdf` (HIST-ET-027). `pdf_artifacts` não tem coluna de aluno: o caminho é
 * `week_version_id` → `week_versions.week_id` → `weeks.athlete_id`. Só PDF de semana (`kind = 'week'`); o PDF de WOD é da equipe.
 * Fase `rest`, ANTES das semanas (L-42): para TODO artefato (também `pending`, `rendering` ou sem `storage_key`), a chave determinística
 * `pdfKey(equipe, artefato)` vai para `cleanup.pdfKeys` (L-68: um `pdf.render` em curso grava o arquivo depois que a linha some) e o id
 * vai para `cleanup.objects` (o `objectId` dos trabalhos `pdf.render`); depois as linhas somem. `finalize` apaga os arquivos.
 */
@Injectable()
export class PdfPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'pdf';
  readonly tables = ['pdf_artifacts'] as const;
  readonly keeps = [] as const;
  readonly order = 65;

  constructor(
    private readonly db: Db,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  private rows(athleteId: string): Promise<ArtifactRow[]> {
    return this.db.client().$queryRaw<ArtifactRow[]>`
      SELECT a.id, a.tenant_id, a.week_version_id, a.status, a.file_name, a.pages::int AS pages, a.generated_at, a.created_at
      FROM pdf_artifacts a
      JOIN week_versions v ON v.tenant_id = a.tenant_id AND v.id = a.week_version_id
      JOIN weeks w ON w.tenant_id = v.tenant_id AND w.id = v.week_id
      WHERE a.kind = 'week' AND w.athlete_id = ${athleteId}::uuid
      ORDER BY a.created_at, a.id`;
  }

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const rows = await this.db.transaction(() => this.rows(athleteId));
    yield {
      path: 'pdfs',
      json: rows.map((r) => ({
        id: r.id, versaoSemanaId: r.week_version_id, estado: r.status, arquivo: r.file_name, paginas: r.pages,
        geradoEm: r.generated_at?.toISOString() ?? null, pedidoEm: r.created_at.toISOString(),
      })),
    };
  }

  async erase(athleteId: string, phase: ErasePhase, ctx: EraseContext): Promise<void> {
    if (phase !== 'rest') return;
    const rows = await this.rows(athleteId);
    if (!rows.length) return;
    await ctx.remember('pdfKeys', rows.map((r) => pdfKey(r.tenant_id, r.id)));
    await ctx.remember('objects', rows.map((r) => r.id));
    await this.db.client().$executeRaw`DELETE FROM pdf_artifacts WHERE id = ANY(${rows.map((r) => r.id)}::uuid[])`;
  }

  /** Apagar objeto ausente não é erro. O orquestrador chama duas vezes: a segunda pega o arquivo gravado por um `pdf.render` em curso. */
  async finalize(_athleteId: string, cleanup: Readonly<Record<string, readonly string[]>>): Promise<void> {
    for (const key of cleanup.pdfKeys ?? []) await this.store.delete(key);
  }
}
