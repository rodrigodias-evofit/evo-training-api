// Contagem de linhas no banco da pilha (evo_e2e) pelo papel `app`, dentro do contexto de uma equipe (Db.asTenant + transação),
// ou seja, sob a RLS. Nunca usa evo_migrator. O papel evo_ops não tem SELECT nas tabelas de equipe, por isso o molde (evo_ops) não serve aqui.
import type { PrismaService } from '../../../src/platform/db/prisma.service.js';
import type { Db } from '../../../src/platform/db/db.js';
import { baseUrls } from '../../support/env.js';
import { makeDb } from '../../support/tenant-db.js';

const TABLE = /^[a-z_]+$/;

export class DbCount {
  private readonly prisma: PrismaService;
  private readonly db: Db;
  constructor(dbName: string) {
    ({ prisma: this.prisma, db: this.db } = makeDb(baseUrls(dbName).app, 2));
  }

  /** Linhas visíveis para a equipe `asTenant` na tabela, com filtro opcional (SQL fixo do teste, parâmetros posicionais). */
  count(asTenant: string, table: string, where = 'true', ...params: unknown[]): Promise<number> {
    if (!TABLE.test(table)) throw new Error(`tabela inválida: ${table}`);
    return this.db.asTenant(asTenant, () =>
      this.db.transaction(async () => {
        const r = await this.db.client().$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, ...params);
        return Number(r[0]!.n);
      }),
    );
  }

  close(): Promise<void> {
    return this.prisma.onModuleDestroy();
  }
}
