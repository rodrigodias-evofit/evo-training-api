import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { EraseContext } from '../../../platform/privacy/index.js';

export type Cleanup = Record<string, string[]>;
/** Filas cujos trabalhos carregam como `objectId` o id de uma linha que o apagamento remove. */
export const PURGE_QUEUES = ['ai.week', 'ai.meal', 'media.purge', 'pdf.render', 'privacy.export'] as const;

/** `deletion_requests` (HIST-ET-027). A linha fica depois do apagamento (L-8): guarda só ids, estado, datas e `cleanup`. */
@Injectable()
export class DeletionRepository {
  constructor(private readonly db: Db) {}

  async hasOpen(userId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM deletion_requests WHERE user_id = ${userId}::uuid AND status IN ('queued', 'running')`;
    return r[0]!.n > 0;
  }

  async insert(userId: string, now: Date): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO deletion_requests (tenant_id, user_id, status, created_at, updated_at)
      VALUES (app_tenant_id(), ${userId}::uuid, 'queued', ${now}::timestamptz, ${now}::timestamptz) RETURNING id`;
    return r[0]!.id;
  }

  /** `running`; `null` se a linha não existe ou já está `done` (repetição do trabalho). */
  async markRunning(id: string, now: Date): Promise<{ userId: string; tenantId: string } | null> {
    const r = await this.db.client().$queryRaw<{ user_id: string; tenant_id: string; status: string }[]>`
      SELECT user_id, tenant_id, status FROM deletion_requests WHERE id = ${id}::uuid FOR UPDATE`;
    const d = r[0];
    if (!d || d.status === 'done') return null;
    await this.db.client().$executeRaw`
      UPDATE deletion_requests SET status = 'running', failure_code = NULL, updated_at = ${now}::timestamptz WHERE id = ${id}::uuid`;
    return { userId: d.user_id, tenantId: d.tenant_id };
  }

  async setHealthPurged(id: string, now: Date): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE deletion_requests SET health_purged_at = COALESCE(health_purged_at, ${now}::timestamptz), updated_at = ${now}::timestamptz WHERE id = ${id}::uuid`;
  }

  async readCleanup(id: string): Promise<Cleanup> {
    const r = await this.db.client().$queryRaw<{ cleanup: Cleanup }[]>`SELECT cleanup FROM deletion_requests WHERE id = ${id}::uuid`;
    return r[0]?.cleanup ?? {};
  }

  async markFailed(id: string, stage: string, now: Date): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE deletion_requests SET status = 'failed', failure_code = ${stage}, updated_at = ${now}::timestamptz WHERE id = ${id}::uuid AND status <> 'done'`;
  }

  async markDone(id: string, now: Date): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE deletion_requests SET status = 'done', completed_at = ${now}::timestamptz, failure_code = NULL, updated_at = ${now}::timestamptz WHERE id = ${id}::uuid`;
  }

  /** `remember` grava na transação corrente, sem repetir valor (L-42). Só ids e chaves de arquivo. */
  eraseContext(id: string): EraseContext {
    return {
      remember: async (kind: string, values: readonly string[]) => {
        if (!/^[a-zA-Z]{1,20}$/.test(kind)) throw new Error('ERASE_CLEANUP_KIND_INVALID');
        if (!values.length) return;
        await this.db.client().$executeRaw`
          UPDATE deletion_requests SET cleanup = jsonb_set(cleanup, ARRAY[${kind}]::text[], COALESCE((
            SELECT jsonb_agg(DISTINCT x ORDER BY x) FROM (
              SELECT jsonb_array_elements_text(COALESCE(cleanup -> ${kind}, '[]'::jsonb)) AS x
              UNION SELECT unnest(${[...values]}::text[])
            ) s), '[]'::jsonb))
          WHERE id = ${id}::uuid`;
      },
    };
  }

  /** Apaga de `pgboss.job` os trabalhos (concluídos ou não) cujo `objectId` é um id apagado, só da equipe do pedido. */
  async purgeJobs(tenantId: string, ids: string[]): Promise<number> {
    if (!ids.length) return 0;
    return this.db.client().$executeRaw`
      DELETE FROM pgboss.job WHERE name = ANY(${[...PURGE_QUEUES]}::text[]) AND data ->> 'tenantId' = ${tenantId} AND data ->> 'objectId' = ANY(${ids}::text[])`;
  }

  // ---- limpeza periódica ----
  openStale(before: Date): Promise<Array<{ id: string }>> {
    return this.db.client().$queryRaw`
      SELECT id FROM deletion_requests WHERE status IN ('queued', 'running') AND updated_at < ${before}::timestamptz ORDER BY updated_at LIMIT 100 FOR UPDATE`;
  }

  failedStale(before: Date): Promise<Array<{ id: string; requeues: number }>> {
    return this.db.client().$queryRaw`
      SELECT id, requeues::int AS requeues FROM deletion_requests WHERE status = 'failed' AND updated_at < ${before}::timestamptz ORDER BY updated_at LIMIT 100 FOR UPDATE`;
  }

  async touch(id: string, now: Date, requeue: boolean): Promise<void> {
    if (requeue) {
      await this.db.client().$executeRaw`
        UPDATE deletion_requests SET status = 'queued', requeues = requeues + 1, updated_at = ${now}::timestamptz WHERE id = ${id}::uuid`;
    } else {
      await this.db.client().$executeRaw`UPDATE deletion_requests SET updated_at = ${now}::timestamptz WHERE id = ${id}::uuid`;
    }
  }
}
