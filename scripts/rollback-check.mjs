#!/usr/bin/env node
// Ensaio de volta de versão com dado (HIST-ET-020, L-48, L-65). Esta história é a dona; a HIST-ET-028 só o estende.
// Uso: node scripts/rollback-check.mjs <tagAlvo> [--from <tagAtual>]
//      node scripts/rollback-check.mjs --prev        (alvo = penúltima chave de scripts/release-map.json; é o que `verificar --rollback` usa)
// <tagAtual> padrão: a última chave do mapa. O script nunca tem lista de tabelas escrita nele: lê as tabelas do próprio banco.
// Passos: banco descartável na <tagAtual> com semente de duas equipes; soma por tabela (só colunas da <tagAlvo>); `down` sem
// confirmação precisa falhar; `down` com confirmação; tabelas novas somem e as somas ficam iguais; equipe B não lê A (papel app);
// `up` de novo: hash do esquema igual, tabelas novas vazias, somas iguais. Sai com 0 só se tudo coincidir.
// O passo pesado (`prisma migrate deploy`) passa pela fila `heavy`. Quem já roda dentro da fila (o vitest) define EVO_NO_HEAVY=1.
// EVO_ROLLBACK_FAULT existe só para as provas de falha proposital: `delete-row:<tabela>` apaga uma linha entre as somas;
// `skip-table:<tabela>` tira a tabela da conferência. Nos dois casos o script precisa sair com 1.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { createEphemeralDb, dropEphemeralDb } from './lib/db-ephemeral.mjs';
import { migratePgBoss } from './lib/pgboss-migrate.mjs';
import { seedRollback } from './seed-rollback.mjs';

const root = new URL('..', import.meta.url).pathname;
const MIGRATIONS = join(root, 'prisma', 'migrations');
const MAP_FILE = join(root, 'scripts', 'release-map.json');
const SCHEMAS = ['public', 'pgboss'];
const PRISMA_TABLE = 'public._prisma_migrations';

export class UsageError extends Error {}

/** Lê os argumentos e devolve { target, from, targetStamp, fromStamp }. Sem <tagAlvo>: UsageError. */
export function resolveTags(argv, map = JSON.parse(readFileSync(MAP_FILE, 'utf8'))) {
  const keys = Object.keys(map);
  const i = argv.indexOf('--from');
  const from = i >= 0 ? argv[i + 1] : keys[keys.length - 1];
  const positional = argv.filter((a, j) => !a.startsWith('--') && argv[j - 1] !== '--from');
  let target = positional[0];
  if (argv.includes('--prev')) target = keys[keys.indexOf(from) - 1];
  if (!target) throw new UsageError('uso: rollback-check.mjs <tagAlvo> [--from <tagAtual>] | --prev');
  if (map[target] === undefined) throw new UsageError(`etiqueta alvo desconhecida: ${target}`);
  if (map[from] === undefined) throw new UsageError(`etiqueta atual desconhecida: ${from}`);
  if (map[target] >= map[from]) throw new UsageError(`a etiqueta alvo (${target}) precisa ser anterior à atual (${from})`);
  return { target, from, targetStamp: map[target], fromStamp: map[from] };
}

const q = (id) => `"${id.replace(/"/g, '""')}"`;
const key = (schema, table) => `${schema}.${table}`;

/** Tabelas (public e pgboss) e colunas em ordem de posição: Map "esquema.tabela" -> [colunas]. */
export async function tableColumns(c) {
  const r = await c.query(
    `SELECT t.table_schema, t.table_name, array_agg(c.column_name::text ORDER BY c.ordinal_position) AS cols
       FROM information_schema.tables t JOIN information_schema.columns c USING (table_schema, table_name)
      WHERE t.table_schema = ANY($1) AND t.table_type = 'BASE TABLE'
      GROUP BY 1, 2 ORDER BY 1, 2`,
    [SCHEMAS],
  );
  return new Map(r.rows.map((x) => [key(x.table_schema, x.table_name), x.cols]));
}

/** Filtro de linhas: em _prisma_migrations, só as migrações que a etiqueta alvo conhece (o down apaga as outras; o up as recria com id novo). */
/** Linhas de referência que uma migração grava: a volta a uma etiqueta anterior tira essas linhas, então a soma só conta as que já existiam no alvo. */
const REFERENCE_ROWS = {
  'public.consent_texts': [{ since: '202701010033', where: 'version < 2' }], // aviso versão 2 (migração 033)
};
export const rowFilter = (table, targetStamp) => {
  const stamp = targetStamp.replace(/\D/g, '');
  if (table === PRISMA_TABLE) return `WHERE split_part(migration_name, '_', 1) <= '${stamp}'`;
  const rule = (REFERENCE_ROWS[table] ?? []).find((r) => stamp < r.since);
  return rule ? `WHERE ${rule.where}` : '';
};

/** Contagem e soma de hashtextextended das colunas dadas (as da etiqueta alvo), sempre as duas. */
export async function sumTable(c, table, cols, where = '') {
  const [schema, name] = table.split('.');
  const row = cols.map((col) => `t.${q(col)}`).join(', ');
  const r = await c.query(`SELECT count(*)::bigint AS n, coalesce(sum(hashtextextended(row(${row})::text, 0)), 0)::text AS s FROM ${q(schema)}.${q(name)} t ${where}`);
  return { count: Number(r.rows[0].n), sum: r.rows[0].s };
}

/** SHA-256 de information_schema.columns, pg_indexes, pg_constraint (definição) e pg_trigger dos esquemas public e pgboss. */
/** Linhas do esquema (colunas, índices, restrições e gatilhos de public e pgboss), em ordem estável. */
export async function schemaLines(c) {
  const parts = [
    // Posição relativa, não o número interno: uma coluna apagada pelo down e recriada pelo up deixa uma vaga no número
    // (ordinal_position 17 vira 18) sem mudar a ordem das colunas. Achado na volta de v0.6.0 (pdf_artifacts.wod_id).
    `SELECT table_schema, table_name, column_name, row_number() OVER (PARTITION BY table_schema, table_name ORDER BY ordinal_position) AS position,
            data_type, udt_name, is_nullable, column_default, character_maximum_length, numeric_precision, numeric_scale
       FROM information_schema.columns WHERE table_schema = ANY($1) ORDER BY 1, 2, 4`,
    'SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = ANY($1) ORDER BY 1, 2, 3',
    `SELECT n.nspname, x.conrelid::regclass::text AS rel, x.conname, pg_get_constraintdef(x.oid) AS def
       FROM pg_constraint x JOIN pg_namespace n ON n.oid = x.connamespace WHERE n.nspname = ANY($1) ORDER BY 1, 2, 3, 4`,
    `SELECT n.nspname, g.tgrelid::regclass::text AS rel, g.tgname, pg_get_triggerdef(g.oid) AS def
       FROM pg_trigger g JOIN pg_class k ON k.oid = g.tgrelid JOIN pg_namespace n ON n.oid = k.relnamespace
      WHERE n.nspname = ANY($1) AND NOT g.tgisinternal ORDER BY 1, 2, 3`,
  ];
  const lines = [];
  for (const sql of parts) for (const row of (await c.query(sql, [SCHEMAS])).rows) lines.push(JSON.stringify(Object.values(row)));
  return lines;
}

/** SHA-256 das linhas de `schemaLines`. */
export async function schemaHash(c) {
  const h = createHash('sha256');
  for (const line of await schemaLines(c)) h.update(line + '\n');
  return h.digest('hex');
}

/** Linhas que só existem antes (-) ou só depois (+): mostra onde o esquema reaplicado mudou. */
export function schemaDiff(before, after) {
  const a = new Set(after), b = new Set(before);
  return [...before.filter((l) => !a.has(l)).map((l) => `- ${l}`), ...after.filter((l) => !b.has(l)).map((l) => `+ ${l}`)];
}

/** Soma de cada tabela da lista conferida. */
export async function snapshot(c, list, columns, targetStamp) {
  const out = new Map();
  for (const t of list) out.set(t, await sumTable(c, t, columns.get(t), rowFilter(t, targetStamp)));
  return out;
}

/** Linhas da tabela final e as tabelas da lista que ficaram sem conferência (cada uma faz o script sair com 1). */
export function compare(expected, before, ...afters) {
  const rows = [];
  const unchecked = [];
  for (const t of expected) {
    const b = before.get(t);
    const as = afters.map((a) => a.get(t));
    if (!b || as.some((a) => !a)) {
      unchecked.push(t);
      continue;
    }
    const ok = as.every((a) => a.count === b.count && a.sum === b.sum);
    rows.push({ table: t, before: b, after: as[0], ok });
  }
  return { rows, unchecked };
}

function prismaDeploy(url) {
  const cmd = [process.execPath, join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'];
  const useHeavy = process.env.EVO_NO_HEAVY !== '1';
  const r = spawnSync(useHeavy ? 'heavy' : cmd[0], useHeavy ? cmd : cmd.slice(1), {
    cwd: root, env: { ...process.env, MIGRATION_DATABASE_URL: url }, encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`prisma migrate deploy falhou (código ${r.status})`);
}

function migrateDown(url, tag, confirm) {
  const db = decodeURIComponent(new URL(url).pathname.slice(1)); // banco descartável deste ensaio: o script exige o nome repetido
  const args = [join(root, 'scripts', 'migrate-down.mjs'), tag, '--target-db', db, ...(confirm ? ['--confirm-data-loss'] : [])];
  return spawnSync(process.execPath, args, { cwd: root, env: { ...process.env, MIGRATION_DATABASE_URL: url }, encoding: 'utf8' });
}

async function queues() {
  // Lê a fonte (o Node 24 tira os tipos sozinho): este script roda em desenvolvimento e no GitHub, onde não há `dist/`.
  return (await import('../src/platform/queue/queues.ts')).QUEUES;
}

async function withClient(url, fn) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Tabelas e colunas da etiqueta alvo: banco auxiliar só com as migrações de carimbo <= alvo, mais o esquema pgboss. */
export async function targetTables(targetStamp) {
  const aux = await createEphemeralDb('rbtarget');
  try {
    const dirs = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    await withClient(aux.migrator, async (c) => {
      for (const m of dirs.filter((d) => d.split('_')[0] <= targetStamp)) await c.query(readFileSync(join(MIGRATIONS, m, 'migration.sql'), 'utf8'));
    });
    await migratePgBoss(aux.migrator, await queues());
    return await withClient(aux.migrator, tableColumns);
  } finally {
    await dropEphemeralDb(aux.name);
  }
}

/** Como papel app, com app.tenant_id da equipe B: quantas linhas de A aparecem e quantas de B (as de B provam que a consulta lê algo). */
export async function crossTenantRows(appUrl, tables, a, b) {
  return withClient(appUrl, async (c) => {
    let ofA = 0;
    let ofB = 0;
    for (const t of tables) {
      const [schema, name] = t.split('.');
      if (schema !== 'public') continue;
      const has = await c.query(
        `SELECT has_table_privilege(current_user, $1, 'SELECT') AS p,
                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $2 AND column_name = 'tenant_id') AS t`,
        [`public.${q(name)}`, name],
      );
      if (!has.rows[0].p || !has.rows[0].t) continue;
      await c.query('BEGIN READ ONLY');
      try {
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [b]);
        const r = await c.query(`SELECT count(*) FILTER (WHERE tenant_id = $1)::int AS a, count(*) FILTER (WHERE tenant_id = $2)::int AS b FROM public.${q(name)}`, [a, b]);
        ofA += r.rows[0].a;
        ofB += r.rows[0].b;
      } finally {
        await c.query('ROLLBACK');
      }
    }
    return { ofA, ofB };
  });
}

const short = (s) => (s ? `${s.count}/${String(s.sum).slice(0, 10)}` : '-');

export async function main(argv) {
  let tags;
  try {
    tags = resolveTags(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
  const { target, from, targetStamp, fromStamp } = tags;
  const fault = process.env.EVO_ROLLBACK_FAULT ?? '';
  const problems = [];
  const fail = (msg) => problems.push(msg);
  console.log(`rollback-check: ${from} -> ${target} (carimbos ${fromStamp} -> ${targetStamp})`);

  const targetCols = await targetTables(targetStamp);
  const db = await createEphemeralDb('rollback');
  try {
    // 1. banco na etiqueta atual
    prismaDeploy(db.migrator);
    const latest = readdirSync(MIGRATIONS).filter((d) => /^\d+_/.test(d)).map((d) => d.split('_')[0]).sort().pop();
    if (fromStamp !== latest) {
      const r = migrateDown(db.migrator, from, true); // banco vazio: desce até a etiqueta atual pedida
      if (r.status !== 0) throw new Error(`não desceu até ${from}`);
    }
    await migratePgBoss(db.migrator, await queues());
    const result = await withClient(db.migrator, async (c) => {
      const currentCols = await tableColumns(c);
      if (currentCols.has(PRISMA_TABLE)) targetCols.set(PRISMA_TABLE, currentCols.get(PRISMA_TABLE)); // criada pelo Prisma, fora do migration.sql
      const linesBefore = await schemaLines(c);
      const hashBefore = await schemaHash(c);
      const newTables = [...currentCols.keys()].filter((t) => !targetCols.has(t));
      const missingNow = [...targetCols.keys()].filter((t) => !currentCols.has(t));
      if (missingNow.length) fail(`tabelas da etiqueta alvo ausentes na atual: ${missingNow.join(', ')}`);
      // 2. semente
      const teams = await seedRollback(db.migrator);
      // 3. somas com as colunas da etiqueta alvo
      const expected = [...targetCols.keys()].filter((t) => currentCols.has(t));
      const checkList = fault.startsWith('skip-table:') ? expected.filter((t) => t !== `public.${fault.slice(11)}`) : expected;
      // Uma coluna que a versão atual apagou (ex.: texto de saúde puro, trocado pela coluna cifrada) não entra na soma:
      // a semente é gravada na versão atual, então ela não tem dado ali. A soma usa as colunas que existem nas duas versões.
      const sumCols = new Map([...targetCols].map(([t, cols]) => [t, currentCols.has(t) ? cols.filter((col) => currentCols.get(t).includes(col)) : cols]));
      const before = await snapshot(c, checkList, sumCols, targetStamp);
      return { teams, hashBefore, linesBefore, newTables, expected, checkList, before, sumCols };
    });
    const { teams, hashBefore, linesBefore, newTables, expected, checkList, before, sumCols } = result;
    console.log(`tabelas conferidas: ${expected.length}; tabelas novas que precisam sumir: ${newTables.join(', ') || 'nenhuma'}`);

    // 4. down sem confirmação precisa falhar e manter as tabelas; com confirmação, sucesso
    const refused = migrateDown(db.migrator, target, false);
    if (refused.status === 0) fail('o down sem --confirm-data-loss passou: a marca -- evo:destroys-data não travou');
    const stillThere = await withClient(db.migrator, async (c) => tableColumns(c));
    const goneEarly = newTables.filter((t) => !stillThere.has(t));
    if (goneEarly.length) fail(`o down recusado apagou tabelas: ${goneEarly.join(', ')}`);
    const confirmed = migrateDown(db.migrator, target, true);
    if (confirmed.status !== 0) fail(`o down com --confirm-data-loss falhou: ${confirmed.stderr.trim()}`);

    if (fault.startsWith('delete-row:')) {
      const t = fault.slice(11);
      await withClient(db.migrator, (c) => c.query(`DELETE FROM public.${q(t)} WHERE ctid = (SELECT ctid FROM public.${q(t)} LIMIT 1)`));
      console.log(`falha proposital: uma linha de ${t} foi apagada entre as somas`);
    }

    // 5. tabelas novas sumiram; somas iguais; equipe B não lê A
    const down = await withClient(db.migrator, async (c) => {
      const cols = await tableColumns(c);
      const left = newTables.filter((t) => cols.has(t));
      if (left.length) fail(`depois do down ainda existem: ${left.join(', ')}`);
      return snapshot(c, checkList.filter((t) => cols.has(t)), sumCols, targetStamp);
    });
    if (!db.app) fail('EVO_APP_PASSWORD ausente: não deu para conferir a RLS');
    else {
      const x = await crossTenantRows(db.app, expected, teams.A.tenantId, teams.B.tenantId);
      console.log(`RLS (papel app, equipe B): ${x.ofA} linhas de A, ${x.ofB} linhas de B`);
      if (x.ofA !== 0) fail(`a equipe B vê ${x.ofA} linhas da equipe A`);
      if (x.ofB === 0) fail('a equipe B não vê nem as próprias linhas: a consulta da RLS não provou nada');
    }

    // 6. up de novo: mesmo esquema, tabelas novas vazias, somas iguais
    prismaDeploy(db.migrator);
    if (fromStamp !== latest) {
      // o deploy aplica tudo o que há no repositório; volta à etiqueta atual, como no passo 1
      const r = migrateDown(db.migrator, from, true);
      if (r.status !== 0) throw new Error(`não desceu de novo até ${from}`);
    }
    const up = await withClient(db.migrator, async (c) => {
      const hashAfter = await schemaHash(c);
      if (hashAfter !== hashBefore) {
        fail(`o esquema reaplicado mudou: hash ${hashBefore.slice(0, 12)} antes, ${hashAfter.slice(0, 12)} depois`);
        for (const l of schemaDiff(linesBefore, await schemaLines(c)).slice(0, 20)) console.log(`  ${l}`);
      }
      for (const t of newTables) {
        const n = Number((await c.query(`SELECT count(*) AS n FROM ${t.split('.').map(q).join('.')}`)).rows[0].n);
        if (n !== 0) fail(`${t} voltou com ${n} linhas`);
      }
      console.log(`hash do esquema: ${hashBefore.slice(0, 12)} antes, ${hashAfter.slice(0, 12)} depois do up`);
      return snapshot(c, checkList, sumCols, targetStamp);
    });

    // 7. tabela final
    const { rows, unchecked } = compare(expected, before, down, up);
    console.log('tabela | antes | depois | ok');
    for (const r of rows) console.log(`${r.table} | ${short(r.before)} | ${short(r.after)} | ${r.ok ? 'ok' : 'DIFERENTE'}`);
    for (const t of newTables) console.log(`${t} | existia | sumiu no down, voltou vazia no up | ${problems.some((p) => p.includes(t)) ? 'FALHOU' : 'ok'}`);
    for (const r of rows.filter((x) => !x.ok)) fail(`${r.table}: contagem ou soma mudou`);
    if (unchecked.length) fail(`tabelas da lista sem conferência: ${unchecked.join(', ')}`);
  } finally {
    await dropEphemeralDb(db.name);
  }
  for (const p of problems) console.error(`rollback-check: ${p}`);
  console.log(problems.length ? `rollback-check: FALHOU (${problems.length} problema(s))` : 'rollback-check: ok');
  return problems.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    console.error(`rollback-check: erro inesperado (${e.code ?? e.name}): ${e.message}`);
    process.exitCode = 1;
  }
}
