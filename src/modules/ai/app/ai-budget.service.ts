import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { periodOf } from '../domain/period.js';
import { AiBudgetRepository } from '../infra/ai-budget.repository.js';

/** Orçamento em milionésimos de dólar por equipe e mês (no fuso da equipe). */
@Injectable()
export class AiBudgetService {
  constructor(
    private readonly repo: AiBudgetRepository,
    private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Período corrente no fuso da equipe do contexto. */
  async currentPeriod(): Promise<string> {
    return periodOf(this.clock.now(), await this.repo.teamTimezone());
  }

  /** Reserva antes da chamada, na transação da fase 1. Não cabe: AI_BUDGET_EXCEEDED (402), e nada fica reservado. */
  async reserve(tenantId: string, period: string, est: bigint): Promise<void> {
    if (!(await this.repo.reserve(tenantId, period, est))) throw new AppError('AI_BUDGET_EXCEEDED', 402);
  }

  async release(tenantId: string, period: string, reserved: bigint, actual: bigint): Promise<void> {
    await this.repo.settle(tenantId, period, reserved, actual);
  }

  estimateFor(kind: 'week' | 'meal' | 'bodyfat_demo'): bigint {
    return BigInt(kind === 'week' ? this.env.AI_EST_WEEK_MICRO : this.env.AI_EST_MEAL_MICRO);
  }

  /** Comando do operador: valor em dólar entre 0 e 10000 vira milionésimos. Devolve false se a equipe não existe. */
  async setTeamLimit(tenantId: string, usd: number): Promise<boolean> {
    if (!Number.isFinite(usd) || usd < 0 || usd > 10000) throw new AppError('VALIDATION_FAILED', 400);
    const micro = BigInt(Math.round(usd * 1e6));
    return this.repo.setTeamLimit(tenantId, micro, await this.currentPeriod());
  }
}
