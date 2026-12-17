// Cria ou atualiza o esquema `pgboss`, as filas e as permissões do papel `app`. Seguro de repetir (idempotente).
// Roda com o papel evo_migrator; o papel `app` só recebe permissão de dados (nunca de criar tabela).
import pg from 'pg';
import { PgBoss } from 'pg-boss';

/** @param {string} url URL do papel evo_migrator. @param {Record<string, { concurrency: number } & Record<string, unknown>>} queues */
export async function migratePgBoss(url, queues) {
  const boss = new PgBoss({ connectionString: url, schema: 'pgboss', migrate: true, createSchema: true, supervise: false, schedule: false, registerInstance: false, max: 2 });
  boss.on('error', () => { /* o erro volta pelo await */ });
  await boss.start();
  try {
    for (const [name, spec] of Object.entries(queues)) {
      const { concurrency: _concurrency, ...options } = spec;
      void _concurrency;
      if (await boss.getQueue(name)) await boss.updateQueue(name, options);
      else await boss.createQueue(name, options);
    }
  } finally {
    await boss.stop({ graceful: true, close: true });
  }
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('GRANT USAGE ON SCHEMA pgboss TO app');
    await c.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO app');
    await c.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO app');
    await c.query('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO app');
  } finally {
    await c.end();
  }
}
