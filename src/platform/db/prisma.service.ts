import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../generated/prisma/client.js';

export type TxClient = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly raw: PrismaClient;
  /** Cliente do papel evo_ops (OPS_DATABASE_URL), pool de 2. Só Db.globalTransaction usa. Undefined sem a variável. */
  readonly ops?: PrismaClient;
  constructor(private readonly connectionString: string, max = 10, opsConnectionString?: string) {
    if (opsConnectionString) {
      this.ops = new PrismaClient({
        adapter: new PrismaPg({
          connectionString: opsConnectionString,
          max: 2,
          connectionTimeoutMillis: 5000,
          idleTimeoutMillis: 30000,
        }),
      });
    }
    const adapter = new PrismaPg({
      connectionString,
      max,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
    this.raw = new PrismaClient({ adapter });
  }
  private readonly closers: Array<() => Promise<void>> = [];

  /**
   * Conexão própria do papel `app`, fora do pool, para uma trava de sessão (`pg_try_advisory_lock`): a trava vive enquanto a conexão vive.
   * Quem abre fecha (`end()`). Só `GateService.trySessionLock` usa.
   */
  async openSession(): Promise<pg.Client> {
    const c = new pg.Client({ connectionString: this.connectionString, connectionTimeoutMillis: 5000 });
    c.on('error', () => undefined); // queda da conexão: a trava some junto; quem usa vê o erro na próxima consulta
    await c.connect();
    return c;
  }

  /** Quem usa o banco em segundo plano (a fila) registra aqui como terminar o trabalho antes de as conexões fecharem. */
  onClose(fn: () => Promise<void>): void {
    this.closers.push(fn);
  }

  async onModuleDestroy() {
    await Promise.all(this.closers.map((f) => f().catch(() => undefined)));
    await this.raw.$disconnect();
    await this.ops?.$disconnect();
  }
}
