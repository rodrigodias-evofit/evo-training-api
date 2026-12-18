#!/usr/bin/env node
// Desce migrações. Uso:
//   node scripts/migrate-down.mjs <tag> [--confirm-data-loss]
//   node scripts/migrate-down.mjs --rehearse
// Opções de teste: --migrations-dir <pasta> --map <arquivo release-map.json>
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { buildUrls, loadEnv, withDatabase } from './lib/env.mjs';
import { dropDatabase } from './lib/drop-db.mjs';

const root = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name) => args.includes(name);
const migrationsDir = resolve(opt('--migrations-dir') ?? join(root, 'prisma', 'migrations'));
const mapFile = resolve(opt('--map') ?? join(root, 'scripts', 'release-map.json'));
const MARK = '-- evo:destroys-data';

const stampOf = (name) => name.split('_')[0];
const fail = (msg) => { console.error(msg); process.exit(1); };

function listMigrations() {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

async function down(tag, confirm) {
  const map = JSON.parse(readFileSync(mapFile, 'utf8'));
  let target;
  if (tag === 'v0.0.0') target = '';
  else if (map[tag] !== undefined) target = map[tag];
  else fail(`etiqueta desconhecida: ${tag}`);

  loadEnv();
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) fail('MIGRATION_DATABASE_URL ausente: rode scripts/dev-up.sh');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const applied = new Set(
      (await client.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'))
        .rows.map((r) => r.migration_name),
    );
    const toDown = listMigrations().filter((m) => stampOf(m) > target).reverse();
    // confere tudo antes de aplicar qualquer coisa
    const plan = [];
    for (const m of toDown) {
      const f = join(migrationsDir, m, 'down.sql');
      if (!existsSync(f)) fail(`${m}: sem down.sql. Pare.`);
      const sql = readFileSync(f, 'utf8');
      if (sql.includes(MARK) && !confirm) fail(`${m}: esta volta apagaria dado de aluno. Use --confirm-data-loss se for isso mesmo.`);
      if (applied.has(m)) plan.push({ m, sql });
      else console.log(`${m}: não está aplicada neste banco; pulada`);
    }
    for (const { m, sql } of plan) {
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('DELETE FROM _prisma_migrations WHERE migration_name = $1', [m]);
        await client.query('COMMIT');
        console.log(`${m}: desceu`);
      } catch (e) {
        await client.query('ROLLBACK');
        fail(`${m}: down.sql falhou e foi desfeito (${e.code ?? 'sem código'})`);
      }
    }
    if (!plan.length) console.log('nada a descer');
  } finally {
    await client.end();
  }
}

const deploy = (migratorUrl) =>
  execFileSync(process.execPath, [join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], {
    cwd: root, env: { ...process.env, MIGRATION_DATABASE_URL: migratorUrl }, stdio: 'pipe',
  });

class RehearseError extends Error {}

async function rehearse() {
  loadEnv();
  const base = buildUrls();
  if (!base.MIGRATION_DATABASE_URL) fail('rode scripts/dev-up.sh antes');
  const name = `evo_rehearse_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base.MIGRATION_DATABASE_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = withDatabase(base.MIGRATION_DATABASE_URL, name);
  // pg não reaproveita cliente fechado: cada bloco abre o seu.
  const withClient = async (fn) => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try { return await fn(c); } finally { await c.end(); }
  };
  const funcs = (c) => c.query(
    "SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY 1")
    .then((r) => r.rows.map((x) => x.proname));
  const sum = (c) => c.query("SELECT string_agg(id || ':' || label, ',' ORDER BY id) AS s FROM probe.items")
    .then((r) => createHash('md5').update(r.rows[0].s).digest('hex'));
  const check = (cond, msg) => { if (!cond) throw new RehearseError(msg); };
  try {
    const { before, s0 } = await withClient(async (c) => {
      await c.query('GRANT USAGE ON SCHEMA public TO app, evo_ops');
      await c.query('ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
      deploy(url);
      const before = await funcs(c);
      check(before.length > 0, 'a migração não criou função nenhuma');
      await c.query('CREATE SCHEMA probe');
      await c.query('CREATE TABLE probe.items (id int PRIMARY KEY, label text NOT NULL)');
      await c.query("INSERT INTO probe.items VALUES (1,'a'),(2,'b'),(3,'c')");
      return { before, s0: await sum(c) };
    });
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'migrate-down.mjs'), 'v0.0.0', '--confirm-data-loss'], {
      cwd: root, env: { ...process.env, MIGRATION_DATABASE_URL: url }, encoding: 'utf8',
    });
    check(r.status === 0, `a descida falhou: ${r.stderr}`);
    await withClient(async (c) => {
      const mid = await funcs(c);
      check(mid.length === 0, `desceu e ainda há funções: ${mid.join(', ')}`);
      check(await sum(c) === s0, 'a soma da sonda mudou depois de descer');
    });
    deploy(url);
    await withClient(async (c) => {
      const after = await funcs(c);
      check(JSON.stringify(after) === JSON.stringify(before), 'as funções não voltaram iguais depois de subir');
      check(await sum(c) === s0, 'a soma da sonda mudou depois de subir');
    });
    console.log(`rehearse: ok (${before.length} funções, sonda ${s0.slice(0, 8)})`);
  } catch (e) {
    console.error(e instanceof RehearseError ? `rehearse: ${e.message}` : `rehearse: erro inesperado (${e.code ?? e.name})`);
    process.exitCode = 1;
  } finally {
    await dropDatabase(admin, name);
    await admin.end();
  }
}

if (flag('--rehearse')) await rehearse();
else {
  const tag = args.find((a) => !a.startsWith('--') && a !== opt('--migrations-dir') && a !== opt('--map'));
  if (!tag) fail('uso: migrate-down.mjs <tag> [--confirm-data-loss] | --rehearse');
  await down(tag, flag('--confirm-data-loss'));
}
