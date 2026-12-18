import { Inject, Injectable } from '@nestjs/common';
import pg from 'pg';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/config.schema.js';

/** Trava consultiva de sessão em posse de quem a pegou. `release` fecha a conexão; repetir não falha. */
export interface HeldLock {
  release(): Promise<void>;
}

/**
 * Trava consultiva que dura mais que uma transação (por exemplo, um arquivo enviado aos poucos).
 * Cada trava usa uma conexão própria do papel `app`, fora do pool do Prisma, e vale para todas as instâncias da API.
 * Se o processo cair ou a conexão fechar, o PostgreSQL solta a trava sozinho: nada fica preso.
 */
@Injectable()
export class SessionLocks {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** `null`: outra sessão já tem a trava (`scope`, `key`). Não espera. */
  async tryAcquire(scope: string, key: string): Promise<HeldLock | null> {
    const client = new pg.Client({ connectionString: this.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
    client.on('error', () => undefined); // queda da conexão: a trava some junto, e o erro não derruba o processo
    let held = false;
    try {
      await client.connect();
      const r = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1), hashtext($2)) AS ok', [scope, key]);
      held = r.rows[0]?.ok === true;
    } finally {
      if (!held) await client.end().catch(() => undefined);
    }
    if (!held) return null;
    let open = true;
    return {
      release: async () => {
        if (!open) return;
        open = false;
        await client.end().catch(() => undefined); // fechar a sessão solta a trava
      },
    };
  }
}
