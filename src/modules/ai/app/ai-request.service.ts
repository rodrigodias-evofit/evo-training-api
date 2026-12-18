import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../../../platform/config/index.js';
import { Db } from '../../../platform/db/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { AuditService } from '../../audit/index.js';
import type { Usage } from '../infra/ai-gateway.js';
import type { AiFailureCode } from '../domain/failures.js';
import { AiRequestsRepository, type AiKind } from '../infra/ai-requests.repository.js';
import { AiBudgetService } from './ai-budget.service.js';
import { settleCostOf } from './cost.js';
import { UserLimit } from './user-limit.js';

export type SettleInput = { ok: true; usage: Usage } | { ok: false; failureCode: AiFailureCode; usage?: Usage };

/**
 * Porta pública do orçamento de IA. Três fases (a chamada à IA fica no meio, fora de transação):
 * 1. `begin`, na transação do pedido: limite por usuário, reserva e linha `queued`. Se a transação desfaz, a reserva desfaz junto.
 * 2. `markRunning`, e a chamada ao gateway.
 * 3. `settle`, em transação nova: acerta o custo, devolve a reserva e grava a auditoria. Idempotente.
 */
@Injectable()
export class AiRequestService {
  private readonly log = new Logger('AiRequestService');

  constructor(
    private readonly db: Db,
    private readonly requests: AiRequestsRepository,
    private readonly budget: AiBudgetService,
    private readonly userLimit: UserLimit,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async begin(i: { kind: 'week' | 'meal'; requestedBy: string; athleteId: string | null }): Promise<{ aiRequestId: string; period: string; reservedMicro: bigint }> {
    const tenantId = currentContext()?.tenantId;
    if (!tenantId) throw new Error('begin exige a equipe no contexto');
    return this.db.transaction(async () => {
      const limit = i.kind === 'week' ? this.env.AI_LIMIT_WEEK_PER_HOUR : this.env.AI_LIMIT_MEAL_PER_DAY;
      await this.userLimit.enforce(i.requestedBy, i.kind, limit); // antes da reserva
      const period = await this.budget.currentPeriod();
      const reservedMicro = this.budget.estimateFor(i.kind);
      await this.budget.reserve(tenantId, period, reservedMicro);
      const aiRequestId = await this.requests.insert({ tenantId, kind: i.kind, requestedBy: i.requestedBy, athleteId: i.athleteId, period, reservedMicro });
      return { aiRequestId, period, reservedMicro };
    });
  }

  /** `true` só para quem levou o pedido de `queued` para `running`. Trabalho repetido ou pedido já acertado recebe `false` e não chama a IA. */
  async markRunning(id: string): Promise<boolean> {
    return this.db.transaction(() => this.requests.markRunning(id));
  }

  /** Estado de pedidos para quem mostra o progresso (módulo `weeks`). */
  async statuses(ids: string[]): Promise<Map<string, { status: 'queued' | 'running' | 'succeeded' | 'failed'; failureCode: string | null; finishedAt: Date | null }>> {
    const rows = await this.db.transaction(() => this.requests.statuses(ids));
    return new Map(rows.map((r) => [r.id, { status: r.status, failureCode: r.failure_code, finishedAt: r.finished_at }]));
  }

  /** O pedido pode ter saído e não voltou com custo (erro depois da chamada, queda no meio): cobra a reserva (L-102). */
  async settleSent(id: string, failureCode: AiFailureCode): Promise<boolean> {
    return this.settle(id, { ok: false, failureCode, usage: this.sentUsage() });
  }

  private sentUsage(): Usage {
    return { provider: this.env.AI_PROVIDER, model: this.env.AI_MODEL_WEEK ?? 'desconhecido', tokensIn: null, tokensOut: null, costMicro: null, costEstimated: true, latencyMs: 0, attempts: 1 };
  }

  /** Devolve `true` quando ESTA chamada fechou o pedido; `false` quando ele já estava fechado (nada muda). */
  async settle(id: string, r: SettleInput): Promise<boolean> {
    return this.db.transaction(async () => {
      const usage = r.usage;
      const cost = settleCostOf(usage);
      // Uma instrução só fecha a linha (só se ainda aberta) e devolve a reserva dela: quem chega depois não acha linha.
      const row = await this.requests.settleRow(id, {
        status: r.ok ? 'succeeded' : 'failed',
        failureCode: r.ok ? null : r.failureCode,
        provider: usage?.provider ?? null,
        model: usage?.model ?? null,
        attempts: usage?.attempts ?? 0,
        tokensIn: usage?.tokensIn ?? null,
        tokensOut: usage?.tokensOut ?? null,
        costMicro: cost.costMicro,
        reserveCharges: cost.reserveCharges,
        costEstimated: cost.estimated,
        latencyMs: usage?.latencyMs ?? null,
      });
      if (!row) return false; // já acertado: nada a fazer (idempotente)
      const actual = BigInt(row.cost_micro);
      await this.budget.release(row.tenant_id, row.period, BigInt(row.reserved_micro), actual);
      await this.audit.record('ai.call', {
        objectType: 'ai_request',
        objectId: id,
        meta: { kind: row.kind, status: r.ok ? 'succeeded' : 'failed', costMicro: Number(actual), ...(usage?.model ? { model: usage.model.slice(0, 80) } : {}) },
      });
      return true;
    });
  }

  /**
   * Pedido que ficou aberto (trabalhador caiu, fila perdeu o trabalho) prenderia a reserva para sempre. Esta varredura o fecha como
   * `AI_TIMEOUT`. Na fila (`queued`), a chamada nunca saiu: a reserva volta e o gasto não muda. Em andamento (`running`), a chamada pode ter
   * sido cobrada: o acerto cobra a reserva (L-102). O módulo `weeks` liga esta função ao corredor de varredura (`SweepRegistry`).
   */
  async releaseStale(olderThanSec: number, limit = 100): Promise<number> {
    const open = await this.db.transaction(() => this.requests.staleOpen(olderThanSec, limit));
    const sent = this.sentUsage();
    for (const { id, running } of open) {
      try {
        await this.settle(id, { ok: false, failureCode: 'AI_TIMEOUT', ...(running ? { usage: sent } : {}) });
      } catch {
        this.log.error('AI_SETTLE errorCode=STALE_RELEASE_FAILED');
      }
    }
    return open.length;
  }

  /** Tipos de pedido que a rota de uso conhece. */
  static kinds: readonly AiKind[] = ['week', 'meal', 'bodyfat_demo'];
}
