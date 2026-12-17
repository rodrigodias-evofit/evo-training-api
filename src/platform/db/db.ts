import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { als, type RequestContext } from '../tenancy/context.js';
import { PrismaService, type TxClient } from './prisma.service.js';

export class TenantContextMissingError extends Error {
  readonly code = 'TENANT_CONTEXT_MISSING';
  constructor() {
    super('sem contexto de equipe');
  }
}
export class GlobalContextUnavailableError extends Error {
  readonly code = 'GLOBAL_CONTEXT_UNAVAILABLE';
  constructor() {
    super('OPS_DATABASE_URL ausente: transação global indisponível');
  }
}
const uuid = z.string().uuid();

@Injectable()
export class Db {
  constructor(private readonly prisma: PrismaService) {}

  /** Transação curta com a equipe do contexto. Se já existe tx, junta-se a ela. */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const ctx = als.getStore();
    if (ctx?.tx) return fn();
    if (!ctx?.tenantId) throw new TenantContextMissingError();
    const tenantId = uuid.parse(ctx.tenantId);
    return this.prisma.raw.$transaction(
      async (tx) => {
        // true = vale só nesta transação. NUNCA use false (vazaria para a próxima requisição do pool).
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        return als.run({ ...ctx, tx, inTx: true }, fn);
      },
      { timeout: 8000, maxWait: 2000 },
    );
  }

  /** Cliente da transação atual. Sem tx, lança erro. */
  client(): TxClient {
    const ctx = als.getStore();
    if (!ctx?.tx) throw new TenantContextMissingError();
    return ctx.tx as TxClient;
  }

  /** Define a equipe do contexto. Só platform/tenancy, platform/queue, src/cli e test/** chamam (BR-7). */
  asTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    const base: RequestContext = als.getStore() ?? { requestId: randomUUID(), inTx: false };
    return als.run({ ...base, tenantId: uuid.parse(tenantId), tx: undefined, inTx: false }, fn);
  }

  /** Há transação aberta neste contexto? (usada por AuditService e pelos clientes externos). */
  hasTransaction(): boolean {
    return als.getStore()?.tx !== undefined;
  }

  /**
   * Transação SEM equipe, só para os comandos do operador: tabelas globais (feature_flags, catálogo base)
   * e auditoria com tenant_id nulo. Roda com o papel `evo_ops` (OPS_DATABASE_URL), NUNCA com `app`:
   * as políticas de D-4 só deixam `evo_ops` escrever `audit_log` com `tenant_id IS NULL`, e o catálogo base
   * e `feature_flags` só com `evo_ops`. Não faz `set_config`. Só `src/cli/**`, `platform/db/**` e `test/**` chamam
   * (BR-7, verificado por check-boundaries). Se OPS_DATABASE_URL faltar, lança GlobalContextUnavailableError.
   */
  async globalTransaction<T>(fn: () => Promise<T>): Promise<T> {
    const ops = this.prisma.ops;
    if (!ops) throw new GlobalContextUnavailableError();
    const base: RequestContext = als.getStore() ?? { requestId: randomUUID(), inTx: false };
    return ops.$transaction(async (tx) => als.run({ ...base, tenantId: undefined, tx, inTx: true }, fn), {
      timeout: 8000,
      maxWait: 2000,
    });
  }
}
