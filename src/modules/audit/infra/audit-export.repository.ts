import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { AuditCsvRow } from '../app/audit-csv.js';

export const AUDIT_EXPORT_BATCH = 1000;

export interface AuditExportFilter {
  start: Date; // inclusive
  end: Date; // exclusivo
  actorId: string | null;
  subjectId: string | null;
  action: string | null;
}
export interface AuditExportBatchRow extends AuditCsvRow {
  id: string;
}

/** Rota 26: leitura da auditoria em lotes por chave. Só leitura; roda na transação curta aberta pelo serviço. */
@Injectable()
export class AuditExportRepository {
  constructor(private readonly db: Db) {}

  /**
   * Início e fim da janela em instantes: `from` 00:00 e o dia depois de `to` 00:00, no fuso da equipe (os dois dias inclusive).
   * O fuso vem de `teams`, só da equipe do contexto.
   */
  async window(from: string, to: string): Promise<{ start: Date; end: Date; timezone: string }> {
    const r = await this.db.client().$queryRaw<Array<{ start: Date; end: Date; timezone: string }>>`
      SELECT (${from}::date::timestamp AT TIME ZONE t.timezone) AS start,
             ((${to}::date + 1)::timestamp AT TIME ZONE t.timezone) AS "end",
             t.timezone
      FROM teams t WHERE t.id = app_tenant_id()`;
    const row = r[0];
    if (!row) throw new Error('equipe do contexto não encontrada');
    return row;
  }

  /**
   * Quantos `audit.export` o usuário gravou na equipe na última hora, e em quantos segundos o mais antigo deles sai da janela.
   * Conta pela própria auditoria (vale com reinício e com várias instâncias).
   */
  async exportsInLastHour(userId: string): Promise<{ n: number; retryAfterSec: number }> {
    const r = await this.db.client().$queryRaw<Array<{ n: number; retry: number | null }>>`
      SELECT count(*)::int AS n, ceil(extract(epoch FROM (min(a.occurred_at) + interval '1 hour' - now())))::int AS retry
        FROM audit_log a
       WHERE a.tenant_id = app_tenant_id() AND a.actor_user_id = ${userId}::uuid AND a.action = 'audit.export'
         AND a.occurred_at > now() - interval '1 hour'`;
    return { n: r[0]?.n ?? 0, retryAfterSec: Math.max(1, r[0]?.retry ?? 1) };
  }

  /**
   * Um lote de até 1000 linhas, em ordem de (occurred_at, id), depois da posição `after`.
   * Filtro de equipe explícito além da RLS; linha sem equipe nunca sai. `meta` não é lido.
   */
  async batch(f: AuditExportFilter, after: { at: Date; id: string } | null): Promise<AuditExportBatchRow[]> {
    return this.db.client().$queryRaw<AuditExportBatchRow[]>`
      SELECT a.id, a.occurred_at, a.actor_user_id, a.actor_roles, a.action, a.subject_user_id, a.object_type, a.object_id, a.request_id
        FROM audit_log a
       WHERE a.tenant_id = app_tenant_id()
         AND a.occurred_at >= ${f.start}::timestamptz AND a.occurred_at < ${f.end}::timestamptz
         AND (${f.actorId}::uuid IS NULL OR a.actor_user_id = ${f.actorId}::uuid)
         AND (${f.subjectId}::uuid IS NULL OR a.subject_user_id = ${f.subjectId}::uuid)
         AND (${f.action}::text IS NULL OR a.action = ${f.action}::text)
         AND (${after?.at ?? null}::timestamptz IS NULL OR (a.occurred_at, a.id) > (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
       ORDER BY a.occurred_at, a.id
       LIMIT ${AUDIT_EXPORT_BATCH}::int`;
  }
}
