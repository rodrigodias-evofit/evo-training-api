#!/usr/bin/env node
// Teste de carga da API (HIST-ET-018 e HIST-ET-020). Uso: node scripts/loadtest.mjs sync|read|write
// Os cenários `read` e `write` (RNF-3) estão descritos no fim do arquivo.
//
// Cenário `sync`: cria 1 sessão e 99 séries (100 operações) e envia o lote duas vezes para POST /v1/sync/batch.
// Imprime { firstMs, secondMs, rowsInDb } e sai com código 1 se:
//   - o segundo envio criar linha a mais;
//   - alguma resposta não for `applied` no primeiro envio e `duplicate` no segundo;
//   - firstMs + secondMs passar de 60000.
// A API é a de LOADTEST_API (padrão http://127.0.0.1:4310). O banco é o de MIGRATION_DATABASE_URL (de .dev/secrets.env), só para criar o aluno de teste:
// o script RECUSA bancos cujo nome não comece com `evo_dev` ou `evo_test`, e nunca roda contra produção. Os dados que ele cria são apagados no fim (o script não grava em tabela de só inserção, como `audit_log` e `terms_acceptances`).
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { buildUrls, loadEnv, readSecrets, withDatabase } from './lib/env.mjs';
import { LOAD_DB, seedLoad } from './seed-load.mjs';

const API = (process.env.LOADTEST_API ?? 'http://127.0.0.1:4310').replace(/\/+$/, '');
const LIMIT_MS = 60_000;
const OPS = 100;

const fail = (msg) => { console.error(msg); process.exitCode = 1; };

/** Aluno de teste com uma semana publicada de um item, criado direto no banco com o papel evo_migrator (ignora a RLS). */
async function seedAthlete(c) {
  const tenantId = randomUUID();
  const tag = randomBytes(4).toString('hex');
  const ids = { tenantId, admin: randomUUID(), coach: randomUUID(), athlete: randomUUID() };
  await c.query('INSERT INTO teams (id, name, name_key) VALUES ($1, $2, $3)', [tenantId, `Equipe Carga ${tag}`, `equipe carga ${tag}`]);
  for (const [key, isAdmin, isCoach, isAthlete] of [['admin', true, false, false], ['coach', false, true, false], ['athlete', false, false, true]]) {
    await c.query(
      `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date) VALUES ($1, $2, $3, $4, 'x', $5, $6, $7, $8)`,
      [ids[key], tenantId, `${key}-${tag}@exemplo.test`, `Pessoa ${key} ${tag}`, isAdmin, isCoach, isAthlete, isAthlete ? '1990-01-01' : null],
    );
  }
  const secret = randomBytes(32).toString('base64url');
  await c.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 hour')`, [tenantId, ids.athlete, createHash('sha256').update(secret).digest()]);
  const ex = (await c.query(
    `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, created_by)
     VALUES ($1, $2, 'Exercício de carga', $3, 'squat', 'strength', 'exercicio de carga execucao', ARRAY['hip'], $4) RETURNING id`,
    [tenantId, `carga_${tag}`, `exercicio de carga ${tag}`, ids.coach],
  )).rows[0].id;
  const week = (await c.query(`INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, '2027-01-04') RETURNING id`, [tenantId, ids.athlete, ids.coach])).rows[0].id;
  const version = (await c.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $4, now(), now()) RETURNING id`,
    [tenantId, week, ids.coach, ids.admin],
  )).rows[0].id; // nasce rascunho: a árvore de versão publicada é imutável (HIST-ET-015)
  const day = (await c.query('INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, 1, 1) RETURNING id', [tenantId, version])).rows[0].id;
  const block = (await c.query(`INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id`, [tenantId, day])).rows[0].id;
  const item = (await c.query(`INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, origin) VALUES ($1, $2, 0, $3, 3, 8, 'none', 'coach') RETURNING id`, [tenantId, block, ex])).rows[0].id;
  await c.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [version]);
  return { ...ids, token: `${tenantId}.${secret}`, exerciseId: ex, versionId: version, itemId: item, weekId: week };
}

async function cleanup(c, s) {
  if (!s) return;
  try {
    await c.query('BEGIN');
    for (const sql of [
      'DELETE FROM pain_alerts WHERE tenant_id = $1', 'DELETE FROM workout_sets WHERE tenant_id = $1', 'DELETE FROM workout_sessions WHERE tenant_id = $1',
      // A semana sai por cascata: a árvore publicada não aceita DELETE direto (HIST-ET-015), mas a cascata a partir de `weeks` passa.
      'DELETE FROM weeks WHERE tenant_id = $1', 'DELETE FROM exercises WHERE tenant_id = $1',
      'DELETE FROM sessions WHERE tenant_id = $1',
      'DELETE FROM users WHERE tenant_id = $1', 'DELETE FROM teams WHERE id = $1',
    ]) await c.query(sql, [s.tenantId]);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    console.error(`limpeza incompleta (o script criou a equipe ${s.tenantId}): ${e.code ?? 'erro'}`);
  }
}

async function post(token, ops) {
  const t0 = performance.now();
  const r = await fetch(`${API}/v1/sync/batch`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ ops }) });
  const body = await r.json().catch(() => null);
  return { status: r.status, body, ms: Math.round(performance.now() - t0) };
}

async function sync() {
  loadEnv();
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) return fail('MIGRATION_DATABASE_URL ausente: rode scripts/dev-up.sh');
  const dbName = new URL(url).pathname.slice(1);
  if (!/^evo_(dev|test)/.test(dbName)) return fail(`banco recusado: ${dbName}. O teste de carga só roda em evo_dev ou evo_test*.`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  let s;
  try {
    s = await seedAthlete(c);
    const sessionId = randomUUID();
    const base = { startedAt: new Date(Date.now() - 3_600_000).toISOString() };
    const ops = [{ seq: 0, entity: 'session', id: sessionId, rev: 1, deleted: false, data: { weekVersionId: s.versionId, dayIndex: 1, deviceId: randomUUID(), startedAt: base.startedAt, finishedAt: null, effortRpe: null, note: null } }];
    for (let i = 1; i < OPS; i++) {
      ops.push({ seq: i, entity: 'set', id: randomUUID(), rev: 1, deleted: false, data: { sessionId, weekItemId: s.itemId, exerciseId: s.exerciseId, setNo: i, loadKg: 60, reps: 8, rpe: 7, done: true, performedAt: base.startedAt } });
    }
    const rows = async () => Number((await c.query('SELECT (SELECT count(*) FROM workout_sessions WHERE id = $1) + (SELECT count(*) FROM workout_sets WHERE session_id = $1) AS n', [sessionId])).rows[0].n);

    const first = await post(s.token, ops);
    const afterFirst = await rows();
    const second = await post(s.token, ops);
    const rowsInDb = await rows();
    console.log(JSON.stringify({ firstMs: first.ms, secondMs: second.ms, rowsInDb }));

    const verdict = (res, want) => res.status === 200 && res.body?.results?.length === OPS && res.body.results.every((r) => r.result === want);
    if (!verdict(first, 'applied')) fail(`primeiro envio: esperado ${OPS} applied; status ${first.status}`);
    if (!verdict(second, 'duplicate')) fail(`segundo envio: esperado ${OPS} duplicate; status ${second.status}`);
    if (rowsInDb !== afterFirst) fail(`o segundo envio criou linha a mais: ${afterFirst} depois do primeiro, ${rowsInDb} depois do segundo`);
    if (rowsInDb !== OPS) fail(`esperadas ${OPS} linhas no banco, há ${rowsInDb}`);
    if (first.ms + second.ms > LIMIT_MS) fail(`tempo somado ${first.ms + second.ms} ms passa de ${LIMIT_MS} ms`);
  } finally {
    await cleanup(c, s);
    await c.end();
  }
}

// ---------------------------------------------------------------------------------------------
// HIST-ET-020: cenários `read` e `write` (RNF-3). Cada um cria o banco `evo_load` no PostgreSQL de teste, aplica as migrações,
// grava os dados de scripts/seed-load.mjs, sobe uma API própria (porta LOADTEST_PORT, padrão 4320), mede e, no fim, mesmo com erro,
// encerra só o processo que iniciou e apaga o banco e as pastas temporárias. Não usa LOADTEST_API: a API medida é sempre a dele.
// Limites: leitura p95 <= 500 ms e escrita p95 <= 800 ms (RNF-3); a meta de TP-12 (leitura p95 <= 150 ms) só gera aviso.
// A medida vale para a máquina em que roda; numa máquina de desenvolvimento ela não representa produção.
const root = new URL('..', import.meta.url).pathname;
const CALLS = 200;
const CONCURRENCY = 4;
const LIMITS = { read: 500, write: 800 };
const TP12_READ_P95 = 150;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Percentil pelo posto mais próximo, em ms inteiros. */
function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function dropLoadDb(adminUrl) {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    // Uma conexão `app` que ainda fecha impede o DROP (o migrator não encerra conexão de outro papel): espera até 10 s.
    for (let i = 0; ; i++) {
      try {
        await c.query(`DROP DATABASE IF EXISTS ${LOAD_DB} WITH (FORCE)`);
        return;
      } catch (e) {
        if (e.code !== '42501' || i >= 100) throw e;
        await sleep(100);
      }
    }
  } finally {
    await c.end();
  }
}

/** Cria evo_load do zero, com os grants por banco, as migrações Prisma e o esquema pgboss. */
async function createLoadDb(base) {
  const admin = new pg.Client({ connectionString: base.MIGRATION_DATABASE_URL });
  await admin.connect();
  try {
    const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [LOAD_DB])).rowCount > 0;
    if (exists) console.error(`${LOAD_DB} já existia (sobra de uma execução anterior deste script): apagado e recriado`);
    await admin.end();
    if (exists) await dropLoadDb(base.MIGRATION_DATABASE_URL);
    const again = new pg.Client({ connectionString: base.MIGRATION_DATABASE_URL });
    await again.connect();
    await again.query(`CREATE DATABASE ${LOAD_DB}`);
    await again.end();
  } catch (e) {
    await admin.end().catch(() => undefined);
    throw e;
  }
  const url = withDatabase(base.MIGRATION_DATABASE_URL, LOAD_DB);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('GRANT USAGE ON SCHEMA public TO app, evo_ops');
    await c.query('ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
  } finally {
    await c.end();
  }
  const env = { ...process.env, MIGRATION_DATABASE_URL: url };
  execFileSync(process.execPath, [join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: root, env, stdio: 'pipe' });
  execFileSync(process.execPath, [join(root, 'scripts', 'migrate-pgboss.mjs')], { cwd: root, env, stdio: 'pipe' });
  return url;
}

/** Sobe `node dist/main.js` contra evo_load e espera GET /healthz por até 60 s. */
async function startApi(appUrl, port, dirs, hmacKey) {
  const log = openSync(join(dirs.base, 'api.log'), 'w');
  const child = spawn(process.execPath, [join(root, 'dist', 'main.js')], {
    cwd: root,
    stdio: ['ignore', log, log],
    env: {
      PATH: process.env.PATH, NODE_ENV: 'test', LOG_LEVEL: 'warn', HOST: '127.0.0.1', PORT: String(port),
      DATABASE_URL: appUrl, AUTH_HMAC_KEY: hmacKey, AI_PROVIDER: 'fake', PDF_DRIVER: 'fake',
      STORAGE_DRIVER: 'disk', STORAGE_DIR: dirs.storage, MAIL_DRIVER: 'file', MAIL_DIR: dirs.mail, COOKIE_SECURE: 'false',
    },
  });
  let exited = false;
  child.once('exit', () => { exited = true; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    if (exited) throw new Error('a API de carga saiu antes de responder (veja o api.log na pasta temporária)');
    try {
      const r = await fetch(`${base}/healthz`);
      if (r.ok) return { child, base };
    } catch { /* ainda subindo */ }
    await sleep(500);
  }
  throw Object.assign(new Error('a API de carga não respondeu /healthz em 60 s'), { child });
}

async function stopApi(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const done = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  const ok = await Promise.race([done.then(() => true), sleep(15_000).then(() => false)]);
  if (!ok) {
    child.kill('SIGKILL');
    await done;
  }
}

/** Roda `jobs` com `CONCURRENCY` conexões simultâneas e devolve as durações e os erros. */
async function runJobs(jobs) {
  const ms = [];
  const errors = [];
  let next = 0;
  const worker = async (w) => {
    while (next < jobs.length) {
      const j = next++;
      const t0 = performance.now();
      let ok = false;
      let why = '';
      try {
        ({ ok, why } = await jobs[j](w));
      } catch (e) {
        why = e.cause?.code ?? e.name;
      }
      ms.push(Math.round(performance.now() - t0));
      if (!ok) errors.push(why);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, w) => worker(w)));
  return { ms, errors };
}

function summarize(name, { ms, errors }, extra) {
  const sorted = [...ms].sort((a, b) => a - b);
  const p = { p50: percentile(sorted, 50), p95: percentile(sorted, 95), p99: percentile(sorted, 99) };
  const out = {
    scenario: name, calls: ms.length, concurrency: CONCURRENCY, ...p, maxMs: sorted.at(-1) ?? null, errors: errors.length,
    errorKinds: [...new Set(errors)].slice(0, 5), limitP95Ms: LIMITS[name], withinLimit: p.p95 !== null && p.p95 <= LIMITS[name],
    ...extra, machine: 'máquina de desenvolvimento (MacBook Air M1, 8 GB)', measuredAt: new Date().toISOString(),
  };
  mkdirSync(join(root, 'scripts', 'out'), { recursive: true });
  writeFileSync(join(root, 'scripts', 'out', `loadtest-${name}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(`${name}: ${out.calls} chamadas, ${CONCURRENCY} conexões; p50 ${p.p50} ms, p95 ${p.p95} ms, p99 ${p.p99} ms; erros ${errors.length}`);
  console.log(`${name}: limite de RNF-3 p95 <= ${LIMITS[name]} ms: ${out.withinLimit ? 'cumprido' : 'ULTRAPASSADO'}`);
  if (errors.length > 0) fail(`${name}: ${errors.length} chamadas sem a resposta esperada (${out.errorKinds.join(', ')})`);
  if (!out.withinLimit) fail(`${name}: p95 ${p.p95} ms passa do limite de RNF-3 (${LIMITS[name]} ms)`);
  return out;
}

/** Ciclo comum: banco, dados, API, medida e limpeza. `measure(seed, api)` devolve o resumo. */
async function withLoadStack(measure) {
  const secrets = readSecrets();
  const base = buildUrls(secrets);
  if (!base.MIGRATION_DATABASE_URL || !base.DATABASE_URL) return fail('senhas de teste ausentes em .dev/secrets.env: rode scripts/dev-up.sh');
  if (!secrets.AUTH_HMAC_KEY) return fail('AUTH_HMAC_KEY ausente em .dev/secrets.env: rode scripts/dev-up.sh');
  const port = Number(process.env.LOADTEST_PORT ?? 4320);
  if (!(await portFree(port))) return fail(`a porta ${port} está ocupada: escolha outra em LOADTEST_PORT (o script não encerra processo alheio)`);
  const dirs = { base: mkdtempSync(join(tmpdir(), 'evo-load-')) };
  dirs.storage = join(dirs.base, 'storage');
  dirs.mail = join(dirs.base, 'mail');
  mkdirSync(dirs.storage);
  mkdirSync(dirs.mail);
  let api;
  let created = false;
  try {
    const t0 = performance.now();
    created = true;
    const migratorUrl = await createLoadDb(base);
    const seed = await seedLoad(migratorUrl);
    console.log(`dados: ${seed.athletes.length} alunos e ${seed.versionIds.length} semanas publicadas em ${Math.round(performance.now() - t0)} ms`);
    try {
      api = await startApi(withDatabase(base.DATABASE_URL, LOAD_DB), port, dirs, secrets.AUTH_HMAC_KEY);
    } catch (e) {
      api = e.child ? { child: e.child } : undefined;
      throw e;
    }
    return await measure(seed, api.base);
  } catch (e) {
    fail(`erro: ${e.message.startsWith('a API') || e.message.startsWith('banco') ? e.message : `${e.code ?? e.name}`}`);
    try {
      const tail = readFileSync(join(dirs.base, 'api.log'), 'utf8').trim().split('\n').slice(-5).join('\n');
      if (tail) console.error(tail);
    } catch { /* sem registro */ }
  } finally {
    await stopApi(api?.child);
    if (created) await dropLoadDb(base.MIGRATION_DATABASE_URL).catch((e) => fail(`não consegui apagar ${LOAD_DB} (${e.code ?? e.name})`));
    rmSync(dirs.base, { recursive: true, force: true });
  }
}

/** 200 GET /v1/week-versions/:id sobre versões sorteadas, com 4 sessões do treinador (uma por conexão). */
async function read() {
  await withLoadStack(async (seed, api) => {
    const pick = () => seed.versionIds[Math.floor(Math.random() * seed.versionIds.length)];
    const jobs = Array.from({ length: CALLS }, () => async (w) => {
      const r = await fetch(`${api}/v1/week-versions/${pick()}`, { headers: { authorization: `Bearer ${seed.coachTokens[w]}` } });
      const body = await r.json().catch(() => null);
      const ok = r.status === 200 && Array.isArray(body?.days) && body.days.length === 5;
      return { ok, why: `HTTP ${r.status}` };
    });
    const out = summarize('read', await runJobs(jobs), { tp12P95Ms: TP12_READ_P95 });
    const tp12 = out.p95 !== null && out.p95 <= TP12_READ_P95;
    console.log(`read: meta de TP-12 p95 <= ${TP12_READ_P95} ms: ${tp12 ? 'cumprida' : 'NÃO cumprida (defeito aberto para a HIST-ET-015, não bloqueia)'}`);
    return out;
  });
}

/** 200 POST /v1/sync/batch, 1 série por envio, 4 por aluno nos 50 alunos, cada uma na sessão de treino que o seed criou. */
async function write() {
  await withLoadStack(async (seed, api) => {
    const performedAt = new Date(Date.now() - 30 * 60_000).toISOString();
    const jobs = Array.from({ length: CALLS }, (_, j) => async () => {
      const a = seed.athletes[j % seed.athletes.length];
      const k = Math.floor(j / seed.athletes.length);
      const item = a.items[0];
      const op = {
        seq: 0, entity: 'set', id: randomUUID(), rev: 1, deleted: false,
        data: { sessionId: a.sessionId, weekItemId: item.id, exerciseId: item.exerciseId, setNo: k + 1, loadKg: 60, reps: 8, rpe: 7, done: true, performedAt },
      };
      const r = await fetch(`${api}/v1/sync/batch`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.token}` }, body: JSON.stringify({ ops: [op] }),
      });
      const body = await r.json().catch(() => null);
      const res = body?.results?.[0];
      const ok = r.status === 200 && res?.result === 'applied';
      return { ok, why: r.status === 200 ? `${res?.result ?? 'sem resultado'}${res?.code ? ` ${res.code}` : ''}` : `HTTP ${r.status}` };
    });
    return summarize('write', await runJobs(jobs), {});
  });
}

const scenarios = { sync, read, write };
const name = process.argv[2];
if (!scenarios[name]) {
  console.error(`uso: node scripts/loadtest.mjs <${Object.keys(scenarios).join('|')}>`);
  process.exit(2);
}
await scenarios[name]();
