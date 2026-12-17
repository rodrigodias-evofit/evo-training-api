import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface BudgetRow {
  limit_micro: bigint;
  reserved_micro: bigint;
  spent_micro: bigint;
}

/** SQL do orçamento. Todo método roda na transação atual (com a equipe do contexto: a RLS filtra). */
@Injectable()
export class AiBudgetRepository {
  constructor(private readonly db: Db) {}

  async teamTimezone(): Promise<string> {
    const rows = await this.db.client().$queryRaw<{ timezone: string }[]>`SELECT timezone FROM teams WHERE id = app_tenant_id()`;
    return rows[0]?.timezone ?? 'UTC';
  }

  /**
   * Reserva `est` no período. Um único UPDATE condicional: a leitura do saldo e a gravação são uma instrução só, então dois pedidos
   * simultâneos nunca passam do limite (o segundo espera o bloqueio da linha e reavalia a condição).
   * Devolve false se não cabe.
   */
  async reserve(tenantId: string, period: string, est: bigint): Promise<boolean> {
    const tx = this.db.client();
    await tx.$executeRaw`INSERT INTO ai_budget_periods (tenant_id, period, limit_micro)
      SELECT ${tenantId}::uuid, ${period}, t.ai_limit_micro FROM teams t WHERE t.id = ${tenantId}::uuid
      ON CONFLICT (tenant_id, period) DO NOTHING`;
    const rows = await tx.$queryRaw<{ reserved_micro: bigint }[]>`UPDATE ai_budget_periods
      SET reserved_micro = reserved_micro + ${est}::bigint
      WHERE tenant_id = ${tenantId}::uuid AND period = ${period}
        AND spent_micro + reserved_micro + ${est}::bigint <= limit_micro
      RETURNING reserved_micro`;
    return rows.length > 0;
  }

  /** Devolve a reserva e soma o custo real ao gasto, numa instrução só. */
  async settle(tenantId: string, period: string, reserved: bigint, actual: bigint): Promise<void> {
    await this.db.client().$executeRaw`UPDATE ai_budget_periods
      SET reserved_micro = GREATEST(reserved_micro - ${reserved}::bigint, 0), spent_micro = spent_micro + ${actual}::bigint
      WHERE tenant_id = ${tenantId}::uuid AND period = ${period}`;
  }

  async find(period: string): Promise<BudgetRow | null> {
    const rows = await this.db.client().$queryRaw<BudgetRow[]>`SELECT limit_micro, reserved_micro, spent_micro FROM ai_budget_periods WHERE tenant_id = app_tenant_id() AND period = ${period}`;
    return rows[0] ?? null;
  }

  async teamLimit(): Promise<bigint | null> {
    const rows = await this.db.client().$queryRaw<{ ai_limit_micro: bigint }[]>`SELECT ai_limit_micro FROM teams WHERE id = app_tenant_id()`;
    return rows[0]?.ai_limit_micro ?? null;
  }

  /** Comando do operador: o teto da equipe e o do período corrente. Devolve false se a equipe não existe. */
  async setTeamLimit(tenantId: string, micro: bigint, period: string): Promise<boolean> {
    const tx = this.db.client();
    const n = await tx.$executeRaw`UPDATE teams SET ai_limit_micro = ${micro}::bigint WHERE id = ${tenantId}::uuid`;
    if (n === 0) return false;
    await tx.$executeRaw`UPDATE ai_budget_periods SET limit_micro = ${micro}::bigint WHERE tenant_id = ${tenantId}::uuid AND period = ${period}`;
    return true;
  }
}
