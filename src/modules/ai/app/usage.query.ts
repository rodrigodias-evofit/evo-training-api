import { Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { periodOf, PERIOD_RE } from '../domain/period.js';
import { AiBudgetRepository } from '../infra/ai-budget.repository.js';
import { AiRequestsRepository, type AiKind } from '../infra/ai-requests.repository.js';
import { AiRequestSubjectRegistry } from './subject-registry.js';

const toNumber = (v: bigint): number => {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('valor acima do inteiro seguro');
  return Number(v);
};

export interface AiUsage {
  month: string;
  limitMicro: number;
  spentMicro: number;
  reservedMicro: number;
  warn80: boolean;
  byKind: Array<{ kind: AiKind; calls: number; succeeded: number; failed: number; costMicro: number }>;
}
export interface AiRequestStatusDto {
  id: string;
  kind: AiKind;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  failureCode: string | null;
  versionId: string | null;
  createdAt: string;
  finishedAt: string | null;
}

/** Rota 24: uso do mês da equipe do token. */
@Injectable()
export class AiUsageQuery {
  constructor(
    private readonly db: Db,
    private readonly budget: AiBudgetRepository,
    private readonly requests: AiRequestsRepository,
    private readonly clock: Clock,
  ) {}

  async get(month?: string): Promise<AiUsage> {
    if (month !== undefined && !PERIOD_RE.test(month)) throw new AppError('VALIDATION_FAILED', 400);
    return this.db.transaction(async () => {
      const period = month ?? periodOf(this.clock.now(), await this.budget.teamTimezone());
      const row = await this.budget.find(period);
      const limit = row ? BigInt(row.limit_micro) : ((await this.budget.teamLimit()) ?? 0n);
      const spent = row ? BigInt(row.spent_micro) : 0n;
      const reserved = row ? BigInt(row.reserved_micro) : 0n;
      const byKind = (await this.requests.usageByKind(period)).map((k) => ({
        kind: k.kind, calls: k.calls, succeeded: k.succeeded, failed: k.failed, costMicro: toNumber(BigInt(k.cost_micro)),
      }));
      return {
        month: period,
        limitMicro: toNumber(limit),
        spentMicro: toNumber(spent),
        reservedMicro: toNumber(reserved),
        warn80: limit > 0n && (spent + reserved) * 100n >= limit * 80n,
        byKind,
      };
    });
  }
}

/** Rota 61: só quem pediu vê o pedido. Outro usuário e outra equipe recebem 404 igual ao de pedido inexistente. */
@Injectable()
export class AiRequestQuery {
  constructor(
    private readonly db: Db,
    private readonly requests: AiRequestsRepository,
    private readonly subjects: AiRequestSubjectRegistry,
  ) {}

  async getOwn(id: string, actorUserId: string): Promise<AiRequestStatusDto> {
    return this.db.transaction(async () => {
      const row = await this.requests.findOwn(id, actorUserId);
      if (!row) throw new NotFoundError();
      return {
        id: row.id,
        kind: row.kind,
        status: row.status,
        failureCode: row.failure_code,
        versionId: await this.subjects.subjectOf(row.kind, row.id),
        createdAt: row.created_at.toISOString(),
        finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
      };
    });
  }
}
