// Fixtures criadas pelo papel evo_migrator (BYPASSRLS). O teste roda como `app`.
// Um banco por arquivo de teste: CREATE DATABASE evo_test_<id> TEMPLATE evo_test_template_<hash>.
// O modelo é recriado sozinho quando uma migração muda (o hash das migrações entra no nome).
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { migratePgBoss } from '../../scripts/lib/pgboss-migrate.mjs';
import { QUEUES } from '../../src/platform/queue/queues.js';
import { baseUrls, withDatabase } from './env.js';

const root = new URL('../..', import.meta.url).pathname;

export interface TestDatabase {
  name: string;
  adminUrl: string; // evo_migrator
  appUrl: string; // app
  opsUrl: string; // evo_ops
  drop: () => Promise<void>;
}

export function migrationsHash(): string {
  const dir = join(root, 'prisma', 'migrations');
  const h = createHash('sha256');
  for (const f of ['scripts/lib/pgboss-migrate.mjs', 'src/platform/queue/queues.ts']) h.update(f + readFileSync(join(root, f), 'utf8')); // o esquema pgboss e as filas também fazem parte do modelo
  for (const m of readdirSync(dir).sort()) {
    for (const f of ['migration.sql', 'down.sql']) {
      try {
        h.update(m + f + readFileSync(join(dir, m, f), 'utf8'));
      } catch {
        /* arquivo ausente */
      }
    }
  }
  return h.digest('hex').slice(0, 8);
}

/** Aplica as migrações com `prisma migrate deploy` (evo_migrator) no banco da URL. */
export function migrateDeploy(migratorUrl: string): void {
  execFileSync(process.execPath, [join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], {
    cwd: root,
    env: { ...process.env, MIGRATION_DATABASE_URL: migratorUrl },
    stdio: 'pipe',
  });
}

/** Grants por banco que o 00-roles.sql dá em evo_dev (valem também para bancos novos). */
async function perDatabaseGrants(adminUrl: string): Promise<void> {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query('GRANT USAGE ON SCHEMA public TO app, evo_ops');
    await c.query('ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
  } finally {
    await c.end();
  }
}

const LOCK = 70001;

async function withLock<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: baseUrls().migrator });
  await c.connect();
  try {
    await c.query('SELECT pg_advisory_lock($1)', [LOCK]);
    return await fn(c);
  } finally {
    await c.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => undefined);
    await c.end();
  }
}

async function ensureTemplate(c: pg.Client): Promise<string> {
  const name = `evo_test_template_${migrationsHash()}`;
  const { rowCount } = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!rowCount) {
    await c.query(`CREATE DATABASE ${name}`);
    const url = withDatabase(baseUrls().migrator, name);
    await perDatabaseGrants(url);
    migrateDeploy(url);
    await migratePgBoss(url, QUEUES);
  }
  return name;
}

/** Banco vazio de migrações (só grants), para testes que aplicam as migrações por conta própria. */
export async function createCleanDatabase(label: string): Promise<TestDatabase> {
  const name = `evo_test_${label}_${randomBytes(4).toString('hex')}`;
  const u = baseUrls();
  await withLock((c) => c.query(`CREATE DATABASE ${name}`));
  await perDatabaseGrants(withDatabase(u.migrator, name));
  return wrap(name);
}

export async function createTestDatabase(workerId: string, opts: { catalog?: boolean } = {}): Promise<TestDatabase> {
  const name = `evo_test_${workerId}_${randomBytes(4).toString('hex')}`;
  await withLock(async (c) => {
    const tpl = await ensureTemplate(c);
    await c.query(`CREATE DATABASE ${name} TEMPLATE ${tpl}`);
  });
  const td = wrap(name);
  if (opts.catalog) await seedCatalog(td.adminUrl);
  return td;
}

interface SeedItem { slug: string; namePt: string; pattern: string; kind: string; videoQuery: string; isTechnique: boolean; highImpact: boolean; stressRegions: string[]; equipment: string[]; substitute: string | null }
/** Grava os 120 exercícios base de prisma/seed/catalog.v1.json (papel evo_migrator, tenant_id nulo). Chame uma vez por banco. */
export async function seedCatalog(adminUrl: string): Promise<void> {
  const file = JSON.parse(readFileSync(join(root, 'prisma', 'seed', 'catalog.v1.json'), 'utf8')) as { exercises: SeedItem[] };
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    const ids = new Map<string, string>();
    for (const e of file.exercises) {
      const key = e.namePt.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
      const r = await c.query(
        `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, is_technique, high_impact, stress_regions)
         VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [e.slug, e.namePt, key, e.pattern, e.kind, e.videoQuery, e.isTechnique, e.highImpact, e.stressRegions],
      );
      ids.set(e.slug, r.rows[0].id);
      for (const q of e.equipment) await c.query('INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES (NULL, $1, $2)', [r.rows[0].id, q]);
    }
    for (const e of file.exercises) {
      if (e.substitute) {
        await c.query('INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES (NULL, $1, $2, $3)', [
          ids.get(e.slug), e.equipment[0], ids.get(e.substitute),
        ]);
      }
    }
  } finally {
    await c.end();
  }
}

function wrap(name: string): TestDatabase {
  const u = baseUrls(name);
  return {
    name,
    adminUrl: u.migrator,
    appUrl: u.app,
    opsUrl: u.ops,
    drop: async () => {
      const c = new pg.Client({ connectionString: baseUrls().migrator });
      await c.connect();
      try {
        // O migrator não pode encerrar conexões de outro papel. Uma conexão `app` que ainda fecha depois do `app.close()`
        // (o pool da fila fecha de forma assíncrona) faz o DROP falhar com 42501: espera até 10 s e tenta de novo.
        for (let i = 0; ; i++) {
          try {
            await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
            break;
          } catch (e) {
            if ((e as { code?: string }).code !== '42501' || i >= 100) {
              const left = await c.query('SELECT usename, application_name, state FROM pg_stat_activity WHERE datname = $1', [name]);
              throw new Error(`DROP ${name} falhou; conexões abertas: ${JSON.stringify(left.rows)}`, { cause: e });
            }
            await new Promise((r) => setTimeout(r, 100));
          }
        }
      } finally {
        await c.end();
      }
    },
  };
}

/** Conexões `app` e `admin` simples (uma conexão cada) para os testes de isolamento. */
export async function connect(url: string): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
}

/** Conexão simples no papel global `evo_ops` (sem contexto de equipe), para provar o que esse papel não pode fazer. */
export const createGlobalRoleClient = (td: TestDatabase): Promise<pg.Client> => connect(td.opsUrl);
