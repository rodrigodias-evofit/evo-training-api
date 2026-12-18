// Banco descartável no PostgreSQL de teste (o mesmo de test/support/db.ts, porta 55432). Único auxiliar deste tipo (N10, L-65).
// createEphemeralDb(prefix) cria `evo_<prefix>_<carimbo>` e dá os grants por banco que o 00-roles.sql dá em evo_dev.
// dropEphemeralDb(name) só apaga um banco que este processo criou por aqui; qualquer outro nome é recusado.
// Nunca imprime senha.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { buildUrls, readSecrets, withDatabase } from './env.mjs';
import { dropDatabase } from './drop-db.mjs';

const created = new Set();

function baseMigratorUrl() {
  const url = process.env.MIGRATION_DATABASE_URL ?? buildUrls().MIGRATION_DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL ausente: rode scripts/dev-up.sh');
  return withDatabase(url, 'evo_dev');
}

/** URLs de um banco já criado: `migrator` (evo_migrator) e `app` (papel app, com RLS). */
export function urlsFor(name) {
  const migrator = withDatabase(baseMigratorUrl(), name);
  const appPw = process.env.EVO_APP_PASSWORD ?? readSecrets().EVO_APP_PASSWORD;
  const app = appPw ? `postgresql://app:${appPw}@127.0.0.1:55432/${name}` : undefined;
  return { migrator, app };
}

/** Cria `evo_<prefix>_<carimbo>` e devolve { name, migrator, app }. */
export async function createEphemeralDb(prefix) {
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(prefix)) throw new Error(`prefixo inválido: ${prefix}`);
  const stamp = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
  const name = `evo_${prefix}_${stamp}`;
  const admin = new pg.Client({ connectionString: baseMigratorUrl() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  created.add(name);
  const urls = urlsFor(name);
  const c = new pg.Client({ connectionString: urls.migrator });
  await c.connect();
  try {
    await c.query('GRANT USAGE ON SCHEMA public TO app, evo_ops');
    await c.query('ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
  } finally {
    await c.end();
  }
  return { name, ...urls };
}

/** Apaga o banco só se este auxiliar o criou neste processo. */
export async function dropEphemeralDb(name) {
  if (!created.has(name)) throw new Error(`recusado: o banco ${name} não foi criado por db-ephemeral`);
  const admin = new pg.Client({ connectionString: baseMigratorUrl() });
  await admin.connect();
  try {
    await dropDatabase(admin, name);
    created.delete(name);
  } finally {
    await admin.end();
  }
}
