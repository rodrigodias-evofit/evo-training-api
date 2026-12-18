import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export type AiKind = 'week' | 'meal' | 'bodyfat_demo';
export type AiStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface AiRequestRow {
  id: string;
  kind: AiKind;
  status: AiStatus;
  failure_code: string | null;
  created_at: Date;
  finished_at: Date | null;
}
export interface SettleFields {
  status: 'succeeded' | 'failed';
  failureCode: string | null;
  provider: string | null;
  model: string | null;
  attempts: number;
  tokensIn: number | null;
  tokensOut: number | null;
  costMicro: bigint; // custo informado
  reserveCharges: number; // chamadas de custo desconhecido: cada uma cobra a reserva da própria linha (L-102)
  costEstimated: boolean;
  latencyMs: number | null;
}

@Injectable()
export class AiRequestsRepository {
  constructor(private readonly db: Db) {}

  /** Trava por usuário até o fim da transação: os pedidos simultâneos do mesmo usuário passam um de cada vez pela contagem. */
  async lockUser(userId: string): Promise<void> {
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`; // coluna void: só $executeRaw a lê
  }

  /** Conta todas as linhas da janela, qualquer status. `retryAfterSec` vem do relógio do banco. */
  async countWindow(userId: string, kind: AiKind, window: '1 hour' | '1 day'): Promise<{ n: number; retryAfterSec: number }> {
    const rows = await this.db.client().$queryRaw<{ n: number; retry: number | null }[]>`
      SELECT count(*)::int AS n,
             GREATEST(1, CEIL(EXTRACT(EPOCH FROM (min(created_at) + ${window}::interval - now()))))::int AS retry
      FROM ai_requests WHERE requested_by = ${userId}::uuid AND kind = ${kind} AND created_at > now() - ${window}::interval`;
    return { n: rows[0]?.n ?? 0, retryAfterSec: rows[0]?.retry ?? 1 };
  }

  async insert(i: { tenantId: string; kind: AiKind; requestedBy: string; athleteId: string | null; period: string; reservedMicro: bigint }): Promise<string> {
    const rows = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, period)
      VALUES (${i.tenantId}::uuid, ${i.kind}, ${i.requestedBy}::uuid, ${i.athleteId}::uuid, 'queued', ${i.reservedMicro}::bigint, ${i.period})
      RETURNING id`;
    return rows[0]!.id;
  }

  /** Só uma chamada leva a linha de `queued` para `running`: quem recebe `true` é o dono do pedido. */
  async markRunning(id: string): Promise<boolean> {
    const n = await this.db.client().$executeRaw`UPDATE ai_requests SET status = 'running' WHERE id = ${id}::uuid AND status = 'queued'`;
    return n === 1;
  }

  /** Estado dos pedidos dados (a RLS limita à equipe). Id inexistente não volta. */
  async statuses(ids: string[]): Promise<Array<{ id: string; status: AiStatus; failure_code: string | null; finished_at: Date | null }>> {
    if (ids.length === 0) return [];
    return this.db.client().$queryRaw`SELECT id, status, failure_code, finished_at FROM ai_requests WHERE id = ANY(${ids}::uuid[])`;
  }

  /** Só acerta linha ainda aberta: quem chega depois não acha linha e não faz nada (idempotente). */
  async settleRow(id: string, f: SettleFields): Promise<{ reserved_micro: bigint; cost_micro: bigint; period: string; tenant_id: string; kind: AiKind } | null> {
    const rows = await this.db.client().$queryRaw<{ reserved_micro: bigint; cost_micro: bigint; period: string; tenant_id: string; kind: AiKind }[]>`
      UPDATE ai_requests SET status = ${f.status}, failure_code = ${f.failureCode}, provider = ${f.provider}, model = ${f.model},
        attempts = ${f.attempts}::smallint, tokens_in = ${f.tokensIn}::int, tokens_out = ${f.tokensOut}::int, cost_micro = ${f.costMicro}::bigint + ${f.reserveCharges}::int * reserved_micro,
        cost_estimated = ${f.costEstimated}, latency_ms = ${f.latencyMs}::int, finished_at = now()
      WHERE id = ${id}::uuid AND status IN ('queued', 'running')
      RETURNING reserved_micro, cost_micro, period, tenant_id, kind`;
    return rows[0] ?? null;
  }

  /** Só do autor (a RLS já limita à equipe). */
  async findOwn(id: string, userId: string): Promise<AiRequestRow | null> {
    const rows = await this.db.client().$queryRaw<AiRequestRow[]>`
      SELECT id, kind, status, failure_code, created_at, finished_at FROM ai_requests WHERE id = ${id}::uuid AND requested_by = ${userId}::uuid`;
    return rows[0] ?? null;
  }

  async usageByKind(period: string): Promise<Array<{ kind: AiKind; calls: number; succeeded: number; failed: number; cost_micro: bigint }>> {
    return this.db.client().$queryRaw`
      SELECT kind, count(*)::int AS calls, (count(*) FILTER (WHERE status = 'succeeded'))::int AS succeeded,
             (count(*) FILTER (WHERE status = 'failed'))::int AS failed, COALESCE(sum(cost_micro), 0)::bigint AS cost_micro
      FROM ai_requests WHERE period = ${period} GROUP BY kind ORDER BY kind`;
  }

  /** Pedidos abertos há mais que `olderThanSec`: o trabalhador caiu ou o pedido nunca terminou. */
  async staleOpen(olderThanSec: number, limit: number): Promise<Array<{ id: string; running: boolean }>> {
    const rows = await this.db.client().$queryRaw<{ id: string; running: boolean }[]>`
      SELECT id, (status = 'running') AS running FROM ai_requests WHERE status IN ('queued', 'running') AND created_at < now() - make_interval(secs => ${olderThanSec}::double precision)
      ORDER BY created_at LIMIT ${limit}::int`;
    return rows;
  }
}
