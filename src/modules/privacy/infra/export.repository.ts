import { Injectable } from '@nestjs/common';
import type { WrappedKeyRow } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';

export interface ExportRow {
  id: string; user_id: string; status: string; created_at: Date; expires_at: Date | null; bytes: bigint | null; failure_code: string | null;
  storage_key: string | null; dek_wrapped: Buffer | null; nonce: Buffer | null; key_version: number | null;
}

/** `export_requests` (HIST-ET-027). Tudo na transação do chamador; o tempo vem do `Clock` do serviço (`now`). */
@Injectable()
export class ExportRepository {
  constructor(private readonly db: Db) {}

  /** Serializa os pedidos do mesmo usuário (rota 97): o segundo pedido espera o primeiro gravar. */
  async lockUser(userId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${userId}::uuid AND status = 'active' FOR UPDATE`;
    return r.length === 1;
  }

  async hasOpen(userId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM export_requests WHERE user_id = ${userId}::uuid AND status IN ('queued', 'running')`;
    return r[0]!.n > 0;
  }

  async countSince(userId: string, since: Date): Promise<number> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM export_requests WHERE user_id = ${userId}::uuid AND created_at > ${since}::timestamptz`;
    return r[0]!.n;
  }

  async insert(userId: string, now: Date): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO export_requests (tenant_id, user_id, status, created_at, updated_at)
      VALUES (app_tenant_id(), ${userId}::uuid, 'queued', ${now}::timestamptz, ${now}::timestamptz) RETURNING id`;
    return r[0]!.id;
  }

  list(userId: string, limit: number): Promise<ExportRow[]> {
    return this.db.client().$queryRaw<ExportRow[]>`
      SELECT id, user_id, status, created_at, expires_at, bytes, failure_code, storage_key, dek_wrapped, nonce, key_version
      FROM export_requests WHERE user_id = ${userId}::uuid ORDER BY created_at DESC, id DESC LIMIT ${limit}::int`;
  }

  async findOwn(userId: string, id: string): Promise<ExportRow | null> {
    const r = await this.db.client().$queryRaw<ExportRow[]>`
      SELECT id, user_id, status, created_at, expires_at, bytes, failure_code, storage_key, dek_wrapped, nonce, key_version
      FROM export_requests WHERE id = ${id}::uuid AND user_id = ${userId}::uuid`;
    return r[0] ?? null;
  }

  async lockForJob(id: string): Promise<{ user_id: string; status: string; user_active: boolean } | null> {
    const r = await this.db.client().$queryRaw<{ user_id: string; status: string; user_active: boolean }[]>`
      SELECT e.user_id, e.status, (u.status = 'active') AS user_active
      FROM export_requests e JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.user_id WHERE e.id = ${id}::uuid FOR UPDATE OF e`;
    return r[0] ?? null;
  }

  async setStatus(id: string, status: 'running' | 'failed', now: Date, failureCode: string | null = null): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE export_requests SET status = ${status}, failure_code = ${failureCode}, updated_at = ${now}::timestamptz WHERE id = ${id}::uuid`;
  }

  /** Erro inesperado do trabalho: `failed` com o código, só se o pedido ainda está `running` (nunca desfaz `ready`, `failed` nem `deleted`). */
  async failIfRunning(id: string, failureCode: string, now: Date): Promise<boolean> {
    const n = await this.db.client().$executeRaw`
      UPDATE export_requests SET status = 'failed', failure_code = ${failureCode}, updated_at = ${now}::timestamptz WHERE id = ${id}::uuid AND status = 'running'`;
    return n === 1;
  }

  /** `ready` só se a exportação ainda está `running` e o usuário ainda está `active` (o apagamento pode ter começado no meio). */
  async markReady(
    id: string, userId: string, w: { key: string; bytes: number; sha256: Buffer; dekWrapped: Buffer; nonce: Buffer; keyVersion: number; expiresAt: Date; now: Date },
  ): Promise<boolean> {
    const n = await this.db.client().$executeRaw`
      UPDATE export_requests SET status = 'ready', storage_key = ${w.key}, bytes = ${w.bytes}::bigint, sha256 = ${w.sha256}, dek_wrapped = ${w.dekWrapped},
             nonce = ${w.nonce}, key_version = ${w.keyVersion}::smallint, expires_at = ${w.expiresAt}::timestamptz, failure_code = NULL, updated_at = ${w.now}::timestamptz
      WHERE id = ${id}::uuid AND status = 'running'
        AND EXISTS (SELECT 1 FROM users WHERE id = ${userId}::uuid AND status = 'active')`;
    return n === 1;
  }

  /** Rota 100: exportação do usuário do link, `ready` e dentro da validade. */
  async findDownloadable(userId: string, id: string, now: Date): Promise<ExportRow | null> {
    const r = await this.db.client().$queryRaw<ExportRow[]>`
      SELECT id, user_id, status, created_at, expires_at, bytes, failure_code, storage_key, dek_wrapped, nonce, key_version
      FROM export_requests
      WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND status = 'ready' AND expires_at > ${now}::timestamptz AND storage_key IS NOT NULL`;
    return r[0] ?? null;
  }

  // ---- limpeza periódica ----
  expiredReady(now: Date): Promise<Array<{ id: string; storage_key: string | null }>> {
    return this.db.client().$queryRaw`
      SELECT id, storage_key FROM export_requests WHERE status = 'ready' AND expires_at < ${now}::timestamptz ORDER BY expires_at LIMIT 500`;
  }

  async markDeleted(ids: string[], now: Date): Promise<number> {
    if (!ids.length) return 0;
    return this.db.client().$executeRaw`
      UPDATE export_requests SET status = 'deleted', storage_key = NULL, dek_wrapped = NULL, nonce = NULL, updated_at = ${now}::timestamptz
      WHERE id = ANY(${ids}::uuid[]) AND status = 'ready'`;
  }

  stuck(before: Date): Promise<Array<{ id: string; requeues: number }>> {
    return this.db.client().$queryRaw`
      SELECT id, requeues::int AS requeues FROM export_requests
      WHERE status IN ('queued', 'running') AND updated_at < ${before}::timestamptz ORDER BY updated_at LIMIT 200 FOR UPDATE`;
  }

  async requeue(id: string, now: Date): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE export_requests SET status = 'queued', requeues = requeues + 1, updated_at = ${now}::timestamptz WHERE id = ${id}::uuid`;
  }

  // ---- apagamento da conta ----
  ofUser(userId: string): Promise<Array<{ id: string; tenant_id: string }>> {
    return this.db.client().$queryRaw`SELECT id, tenant_id FROM export_requests WHERE user_id = ${userId}::uuid`;
  }

  async deleteOfUser(userId: string): Promise<void> {
    await this.db.client().$executeRaw`DELETE FROM export_requests WHERE user_id = ${userId}::uuid`;
  }

  /** Rotação da chave mestra: exportações da equipe com DEK de versão diferente da atual, em ordem de id, depois de `after`. */
  oldKeys(current: number, after: string, limit: number): Promise<WrappedKeyRow[]> {
    return this.db.client().$queryRaw<WrappedKeyRow[]>`
      SELECT id, dek_wrapped, key_version::int AS key_version FROM export_requests
      WHERE dek_wrapped IS NOT NULL AND key_version IS NOT NULL AND key_version <> ${current}::smallint AND id > ${after}::uuid
      ORDER BY id LIMIT ${limit}`;
  }

  /** Troca a DEK embrulhada e a versão só se a linha ainda tem as lidas. Devolve 1 ou 0. */
  replaceKey(id: string, oldVersion: number, oldDek: Buffer, dek: Buffer, version: number): Promise<number> {
    return this.db.client().$executeRaw`
      UPDATE export_requests SET dek_wrapped = ${dek}, key_version = ${version}::smallint
      WHERE id = ${id}::uuid AND key_version = ${oldVersion}::smallint AND dek_wrapped = ${oldDek}`;
  }
}
