#!/usr/bin/env node
// Cria o esquema `pgboss` e as filas (dist/platform/queue/queues.js). Roda com MIGRATION_DATABASE_URL (evo_migrator),
// depois das migrações Prisma, e de novo sempre que nasce uma fila nova. Idempotente. Rode `yarn build` antes.
import { migratePgBoss } from './lib/pgboss-migrate.mjs';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL ausente');
  process.exit(1);
}
const { QUEUES } = await import('../dist/platform/queue/queues.js');
await migratePgBoss(url, QUEUES);
console.log('migrate-pgboss: ok');
