import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { AUDIT_EXPORT_MAX_DAYS } from '../api/dto/audit-export.dto.js';
import type { AuditAction } from '../audit.actions.js';
import { AUDIT_EXPORT_BATCH, AuditExportRepository, type AuditExportFilter } from '../infra/audit-export.repository.js';
import { auditCsvLine, csvFilename } from './audit-csv.js';
import { AuditService } from './audit.service.js';

const DAY_MS = 86_400_000;

export interface AuditExportQuery {
  from: string; // AAAA-MM-DD, inclusive
  to: string; // AAAA-MM-DD, inclusive
  actorId?: string;
  subjectId?: string;
  action?: AuditAction;
}
export interface AuditExportPlan {
  filename: string;
  filter: AuditExportFilter;
  timezone: string;
}

/** Dias da janela, os dois extremos inclusive. `to` antes de `from` ou mais de 366 dias: 422 (L-89, L-130). */
export function exportWindowDays(from: string, to: string): number {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  if (!Number.isFinite(days) || days < 1 || days > AUDIT_EXPORT_MAX_DAYS) throw new AppError('VALIDATION_FAILED', 422);
  return days;
}

/**
 * Rota 26. `prepare` confere a janela, grava `audit.export` (só filtros, sem conteúdo) e acha os limites no fuso da equipe,
 * antes de qualquer byte da resposta. `chunks` lê em lotes de 1000, cada lote numa transação curta, e devolve o texto de cada lote:
 * o intervalo inteiro nunca fica em memória.
 */
@Injectable()
export class AuditExportService {
  constructor(
    private readonly db: Db,
    private readonly repo: AuditExportRepository,
    private readonly audit: AuditService,
  ) {}

  async prepare(q: AuditExportQuery): Promise<AuditExportPlan> {
    exportWindowDays(q.from, q.to);
    const meta: Record<string, string> = { from: q.from, to: q.to };
    if (q.actorId) meta.actorId = q.actorId;
    if (q.subjectId) meta.subjectId = q.subjectId;
    if (q.action) meta.action = q.action;
    const w = await this.db.transaction(async () => {
      await this.audit.record('audit.export', { meta });
      return this.repo.window(q.from, q.to);
    });
    return {
      filename: csvFilename(q.from, q.to),
      timezone: w.timezone,
      filter: { start: w.start, end: w.end, actorId: q.actorId ?? null, subjectId: q.subjectId ?? null, action: q.action ?? null },
    };
  }

  async *chunks(plan: AuditExportPlan): AsyncGenerator<string> {
    let after: { at: Date; id: string } | null = null;
    for (;;) {
      const rows = await this.db.transaction(() => this.repo.batch(plan.filter, after));
      if (rows.length === 0) return;
      let text = '';
      for (const r of rows) text += auditCsvLine(r, plan.timezone);
      yield text;
      if (rows.length < AUDIT_EXPORT_BATCH) return;
      const last = rows[rows.length - 1]!;
      after = { at: last.occurred_at, id: last.id };
    }
  }
}
