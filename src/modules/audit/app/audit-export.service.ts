import { Inject, Injectable } from '@nestjs/common';
import { Db, SessionLocks, type HeldLock } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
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
  /** Trava da equipe: quem recebe o plano solta a trava quando o arquivo termina ou falha. */
  lock: HeldLock;
}

/** Limites da rota 26: um arquivo por equipe de cada vez e `perAdminPerHour` arquivos por administrador por hora. */
export interface AuditExportLimits {
  perAdminPerHour: number;
}
export const AUDIT_EXPORT_LIMITS = Symbol('AUDIT_EXPORT_LIMITS');
export const DEFAULT_AUDIT_EXPORT_LIMITS: AuditExportLimits = { perAdminPerHour: 10 };
/** Escopo da trava consultiva por equipe (`SessionLocks`). */
export const AUDIT_EXPORT_LOCK_SCOPE = 'evo.audit.export';

/** Dias da janela, os dois extremos inclusive. `to` antes de `from` ou mais de 366 dias: 422 (L-89, L-130). */
export function exportWindowDays(from: string, to: string): number {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  if (!Number.isFinite(days) || days < 1 || days > AUDIT_EXPORT_MAX_DAYS) throw new AppError('VALIDATION_FAILED', 422);
  return days;
}

/**
 * Rota 26. `prepare` confere a janela, pega a trava da equipe (outra exportação em andamento: 409 `AUDIT_EXPORT_BUSY`), confere o limite
 * por administrador por hora (429 `RATE_LIMITED`), grava `audit.export` (só filtros, sem conteúdo) e acha os limites no fuso da equipe,
 * antes de qualquer byte da resposta. `chunks` lê em lotes de 1000, cada lote numa transação curta, e devolve o texto de cada lote:
 * o intervalo inteiro nunca fica em memória.
 */
@Injectable()
export class AuditExportService {
  constructor(
    private readonly db: Db,
    private readonly repo: AuditExportRepository,
    private readonly audit: AuditService,
    private readonly locks: SessionLocks,
    @Inject(AUDIT_EXPORT_LIMITS) private readonly limits: AuditExportLimits,
  ) {}

  async prepare(q: AuditExportQuery): Promise<AuditExportPlan> {
    exportWindowDays(q.from, q.to);
    const ctx = currentContext();
    const tenantId = ctx?.tenantId;
    const userId = ctx?.actor?.userId;
    if (!tenantId || !userId) throw new AppError('AUTH_REQUIRED', 401);
    const meta: Record<string, string> = { from: q.from, to: q.to };
    if (q.actorId) meta.actorId = q.actorId;
    if (q.subjectId) meta.subjectId = q.subjectId;
    if (q.action) meta.action = q.action;
    const lock = await this.locks.tryAcquire(AUDIT_EXPORT_LOCK_SCOPE, tenantId);
    if (!lock) throw new AppError('AUDIT_EXPORT_BUSY', 409);
    try {
      const w = await this.db.transaction(async () => {
        const recent = await this.repo.exportsInLastHour(userId);
        if (recent.n >= this.limits.perAdminPerHour) throw new AppError('RATE_LIMITED', 429, [], recent.retryAfterSec);
        await this.audit.record('audit.export', { meta });
        return this.repo.window(q.from, q.to);
      });
      return {
        filename: csvFilename(q.from, q.to),
        timezone: w.timezone,
        filter: { start: w.start, end: w.end, actorId: q.actorId ?? null, subjectId: q.subjectId ?? null, action: q.action ?? null },
        lock,
      };
    } catch (e) {
      await lock.release();
      throw e;
    }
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
