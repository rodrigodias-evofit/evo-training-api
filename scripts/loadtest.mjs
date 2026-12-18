#!/usr/bin/env node
// Teste de carga da API (HIST-ET-018, HIST-ET-020 e HIST-ET-028). Uso: node scripts/loadtest.mjs sync|read|write|tp15
// Os cenários `read` e `write` (RNF-3) e `tp15` (TP-15) estão descritos no fim do arquivo.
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
import { LOAD_DB, seedLoad, seedTp15, TP15 } from './seed-load.mjs';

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
    // Uma conexão `app` que ainda fecha impede o DROP (o migrator não encerra conexão de outro papel): espera até 30 s.
    for (let i = 0; ; i++) {
      try {
        await c.query(`DROP DATABASE IF EXISTS ${LOAD_DB} WITH (FORCE)`);
        return;
      } catch (e) {
        if (e.code !== '42501' || i >= 300) throw e;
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
async function startApi(appUrl, port, dirs, hmacKey, extraEnv = {}) {
  const log = openSync(join(dirs.base, 'api.log'), 'w');
  const child = spawn(process.execPath, [join(root, 'dist', 'main.js')], {
    cwd: root,
    stdio: ['ignore', log, log],
    env: {
      PATH: process.env.PATH, NODE_ENV: 'test', LOG_LEVEL: 'warn', HOST: '127.0.0.1', PORT: String(port),
      DATABASE_URL: appUrl, AUTH_HMAC_KEY: hmacKey, AI_PROVIDER: 'fake', PDF_DRIVER: 'fake',
      STORAGE_DRIVER: 'disk', STORAGE_DIR: dirs.storage, MAIL_DRIVER: 'file', MAIL_DIR: dirs.mail, COOKIE_SECURE: 'false',
      // chaves de mídia só na memória: o MediaModule não sobe sem elas (L-123)
      PHOTO_MASTER_KEY: randomBytes(32).toString('base64'), PHOTO_LINK_SECRET: randomBytes(32).toString('base64url'),
      PRIVACY_CONTACT_EMAIL: 'privacidade@exemplo.test', // o módulo de privacidade (HIST-ET-027) não sobe sem o contato
      ...extraEnv,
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
async function withLoadStack(measure, { seedFn = seedLoad, apiEnv = {} } = {}) {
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
    const seed = await seedFn(migratorUrl);
    console.log(seed.teams
      ? `dados: ${seed.teams.length} equipes, ${seed.sessions} sessões e ${seed.sets} séries em ${Math.round(performance.now() - t0)} ms`
      : `dados: ${seed.athletes.length} alunos e ${seed.versionIds.length} semanas publicadas em ${Math.round(performance.now() - t0)} ms`);
    try {
      api = await startApi(withDatabase(base.DATABASE_URL, LOAD_DB), port, dirs, secrets.AUTH_HMAC_KEY, apiEnv);
    } catch (e) {
      api = e.child ? { child: e.child } : undefined;
      throw e;
    }
    return await measure(seed, api.base, migratorUrl);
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

// ---------------------------------------------------------------------------------------------
// HIST-ET-028: cenário `tp15` (TP-15). Roda só sozinho, pela fila (`heavy node scripts/loadtest.mjs tp15`), fora de qualquer onda de agentes.
// Dados de scripts/seed-load.mjs (`seedTp15`): 20 equipes, 2.000 alunos, 20 treinadores e 1.000.000 de séries, no banco `evo_load`.
// Login real (rota 1) de 20 treinadores e 200 alunos (10 por equipe). Depois, 60 s com 20 conexões:
//   leituras (80%): GET /v1/athletes/me/offline-pack (aluno), GET /v1/athletes/:id/sessions e GET /v1/athletes/:id/meals
//                   (o próprio aluno ou o treinador dele), GET /v1/me;
//   escritas (20%): POST /v1/sync/batch com 5 operações `set` novas e `Idempotency-Key` próprio.
// Cada usuário manda no máximo um pedido a cada 600 ms (100 por minuto), abaixo do limite de 120 por minuto por token (L-82);
// cada um tem um IP próprio (X-Evo-Client-Ip com a chave da web, L-81), como pessoas em redes diferentes. Assim nenhum 429 é esperado.
// Dado cruzado: todo UUID de cada resposta é procurado nos ids gravados (e, no fim, no banco); id de outra equipe conta como cruzado.
// Sai com código 1 se: p95 de leitura > 500 ms, p95 de escrita > 800 ms, qualquer 5xx, qualquer 429, taxa de erro > 0,5% ou dado cruzado.
const TP15_RUN = { durationMs: 60_000, connections: 20, readShare: 0.8, loginsPerTeam: 10, perTokenMs: 600 };
const TP15_LIMITS = { readP95: 500, writeP95: 800, errorRate: 0.005 };
const UUID_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function groupStats(ms) {
  const sorted = [...ms].sort((a, b) => a - b);
  return { count: sorted.length, p50: percentile(sorted, 50), p95: percentile(sorted, 95), p99: percentile(sorted, 99), maxMs: sorted.at(-1) ?? null };
}

async function tp15() {
  const webKey = randomBytes(32).toString('base64url');
  await withLoadStack(async (seed, api, migratorUrl) => {
    const owner = new Map(); // id conhecido → equipe
    for (const t of seed.teams) {
      for (const id of [t.tenantId, t.adminId, t.coachId, ...t.exercises]) owner.set(id, t.tenantId);
      for (const a of t.athletes) for (const id of [a.id, a.versionId, a.weekId, ...a.writeSessions, ...a.items.flatMap((i) => [i.id, i.exerciseId])]) owner.set(id, t.tenantId);
    }
    const ipOf = (n) => `10.${(n >> 8) & 255}.${n & 255}.15`;
    const users = [];
    let n = 0;
    for (const t of seed.teams) {
      users.push({ kind: 'coach', email: t.coachEmail, tenant: t.tenantId, id: t.coachId, team: t, ip: ipOf(++n), next: 0 });
      for (const a of t.athletes.slice(0, TP15_RUN.loginsPerTeam)) users.push({ kind: 'athlete', email: a.email, tenant: t.tenantId, id: a.id, athlete: a, team: t, ip: ipOf(++n), next: 0, sent: 0 });
    }
    const hdr = (u, extra = {}) => ({ 'x-evo-web-key': webKey, 'x-evo-client-ip': u.ip, ...extra });
    for (let i = 0; i < users.length; i += 8) {
      await Promise.all(users.slice(i, i + 8).map(async (u) => {
        const r = await fetch(`${api}/v1/auth/login`, {
          method: 'POST', headers: hdr(u, { 'content-type': 'application/json' }),
          body: JSON.stringify({ email: u.email, password: seed.password, client: u.kind === 'athlete' ? 'mobile' : 'web' }),
        });
        const b = await r.json().catch(() => null);
        if (r.status !== 200 || !b?.token) throw new Error(`a API recusou o login de teste (HTTP ${r.status})`);
        u.token = b.token;
      }));
    }
    console.log(`tp15: ${users.length} logins (${users.filter((u) => u.kind === 'coach').length} treinadores e ${users.filter((u) => u.kind === 'athlete').length} alunos)`);
    const coaches = users.filter((u) => u.kind === 'coach');
    const athletes = users.filter((u) => u.kind === 'athlete');
    const take = (pool) => {
      const now = performance.now();
      const start = Math.floor(Math.random() * pool.length);
      for (let i = 0; i < pool.length; i++) {
        const u = pool[(start + i) % pool.length];
        if (u.next <= now) { u.next = now + TP15_RUN.perTokenMs; return u; }
      }
      return null;
    };
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

    const res = { read: [], write: [] };
    const errs = { read: 0, write: 0 };
    const byStatus = {};
    const kinds = {};
    let s5xx = 0;
    let s429 = 0;
    let cross = 0;
    const unknown = new Map(); // id desconhecido → equipes que o receberam
    const scan = (u, text) => {
      for (const m of text.matchAll(UUID_G)) {
        const id = m[0].toLowerCase();
        const t = owner.get(id);
        if (t === undefined) {
          if (unknown.size < 300_000 || unknown.has(id)) (unknown.get(id) ?? unknown.set(id, new Set()).get(id)).add(u.tenant);
        } else if (t !== u.tenant) cross += 1;
      }
    };
    const call = async (group, label, u, method, path, body, ok) => {
      const headers = hdr(u, { authorization: `Bearer ${u.token}` });
      if (body) Object.assign(headers, { 'content-type': 'application/json', 'idempotency-key': randomUUID() });
      const t0 = performance.now();
      let status = 0;
      let text = '';
      try {
        const r = await fetch(`${api}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
        status = r.status;
        text = await r.text();
      } catch (e) {
        status = -1;
        text = String(e.cause?.code ?? e.name);
      }
      res[group].push(Math.round(performance.now() - t0));
      byStatus[status] = (byStatus[status] ?? 0) + 1;
      if (status >= 500) s5xx += 1;
      if (status === 429) s429 += 1;
      let good = false;
      try { good = ok(status, text ? JSON.parse(text) : null); } catch { good = false; }
      if (!good) { errs[group] += 1; kinds[`${label} ${status}`] = (kinds[`${label} ${status}`] ?? 0) + 1; }
      if (status === 200) scan(u, text);
    };
    const ok200 = (st) => st === 200;
    const reads = [
      async () => { const u = take(athletes); if (!u) return false; await call('read', 'offline-pack', u, 'GET', '/v1/athletes/me/offline-pack', null, ok200); return true; },
      async () => {
        const self = Math.random() < 0.5;
        const u = take(self ? athletes : coaches); if (!u) return false;
        const target = self ? u.id : pick(u.team.athletes).id;
        await call('read', 'sessions', u, 'GET', `/v1/athletes/${target}/sessions`, null, (st, b) => st === 200 && Array.isArray(b?.items));
        return true;
      },
      async () => {
        const self = Math.random() < 0.5;
        const u = take(self ? athletes : coaches); if (!u) return false;
        const target = self ? u.id : pick(u.team.athletes).id;
        await call('read', 'meals', u, 'GET', `/v1/athletes/${target}/meals`, null, (st, b) => st === 200 && Array.isArray(b?.items));
        return true;
      },
      async () => { const u = take(Math.random() < 0.5 ? athletes : coaches); if (!u) return false; await call('read', 'me', u, 'GET', '/v1/me', null, (st, b) => st === 200 && b?.user?.id === u.id); return true; },
    ];
    const write = async () => {
      const u = take(athletes);
      if (!u) return false;
      const a = u.athlete;
      const performedAt = new Date(Date.now() - 30 * 60_000).toISOString();
      const ops = [];
      for (let k = 0; k < 5; k++) {
        const i = u.sent++;
        const item = a.items[i % 4];
        const id = randomUUID();
        owner.set(id, u.tenant);
        ops.push({ seq: k, entity: 'set', id, rev: 1, deleted: false, data: {
          sessionId: a.writeSessions[Math.floor(i / 396) % a.writeSessions.length], weekItemId: item.id, exerciseId: item.exerciseId,
          setNo: (Math.floor(i / 4) % 99) + 1, loadKg: 60, reps: 8, rpe: 7, done: true, performedAt,
        } });
      }
      await call('write', 'sync', u, 'POST', '/v1/sync/batch', { ops }, (st, b) => st === 200 && b?.results?.length === 5 && b.results.every((x) => x.result === 'applied'));
      return true;
    };

    const t0 = performance.now();
    const deadline = t0 + TP15_RUN.durationMs;
    const worker = async () => {
      while (performance.now() < deadline) {
        const done = Math.random() < TP15_RUN.readShare ? await pick(reads)() : await write();
        if (!done) await sleep(2);
      }
    };
    await Promise.all(Array.from({ length: TP15_RUN.connections }, worker));
    const elapsedS = (performance.now() - t0) / 1000;

    // ids que o script não conhecia: procura no banco (papel evo_migrator) a equipe de cada um
    if (unknown.size > 0) {
      const c = new pg.Client({ connectionString: migratorUrl });
      await c.connect();
      try {
        const ids = [...unknown.keys()];
        for (let i = 0; i < ids.length; i += 20_000) {
          const part = ids.slice(i, i + 20_000);
          const rows = (await c.query(
            `SELECT id::text, tenant_id::text FROM workout_sets WHERE id = ANY($1::uuid[])
             UNION ALL SELECT id::text, tenant_id::text FROM workout_sessions WHERE id = ANY($1::uuid[])
             UNION ALL SELECT id::text, tenant_id::text FROM week_items WHERE id = ANY($1::uuid[])
             UNION ALL SELECT id::text, tenant_id::text FROM week_blocks WHERE id = ANY($1::uuid[])
             UNION ALL SELECT id::text, tenant_id::text FROM week_days WHERE id = ANY($1::uuid[])
             UNION ALL SELECT id::text, tenant_id::text FROM consents WHERE id = ANY($1::uuid[])
             UNION ALL SELECT id::text, tenant_id::text FROM sessions WHERE id = ANY($1::uuid[])`,
            [part],
          )).rows;
          for (const r of rows) for (const t of unknown.get(r.id) ?? []) if (t !== r.tenant_id) cross += 1;
        }
      } finally {
        await c.end();
      }
    }

    const total = res.read.length + res.write.length;
    const errors = errs.read + errs.write;
    const read = { ...groupStats(res.read), errors: errs.read };
    const writeG = { ...groupStats(res.write), errors: errs.write };
    const out = {
      scenario: 'tp15', durationS: Math.round(elapsedS), connections: TP15_RUN.connections, users: users.length,
      data: { teams: seed.teams.length, athletes: seed.teams.length * TP15.ATHLETES_PER_TEAM, coaches: seed.teams.length, workoutSets: seed.sets, workoutSessions: seed.sessions },
      requests: total, rps: Math.round(total / elapsedS), read, write: writeG,
      errors, errorRate: total ? Number((errors / total).toFixed(5)) : null, status5xx: s5xx, status429: s429, crossTenant: cross,
      statusCounts: byStatus, errorKinds: kinds, uuidsCheckedInDb: unknown.size,
      limits: { readP95Ms: TP15_LIMITS.readP95, writeP95Ms: TP15_LIMITS.writeP95, errorRate: TP15_LIMITS.errorRate },
      machine: 'máquina de desenvolvimento (MacBook Air M1, 8 GB)', measuredAt: new Date().toISOString(),
    };
    mkdirSync(join(root, 'scripts', 'out'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'out', 'loadtest-tp15.json'), JSON.stringify(out, null, 2) + '\n');
    console.log(JSON.stringify(out, null, 2));
    if (read.p95 === null || read.p95 > TP15_LIMITS.readP95) fail(`tp15: p95 de leitura ${read.p95} ms passa de ${TP15_LIMITS.readP95} ms`);
    if (writeG.p95 === null || writeG.p95 > TP15_LIMITS.writeP95) fail(`tp15: p95 de escrita ${writeG.p95} ms passa de ${TP15_LIMITS.writeP95} ms`);
    if (s5xx > 0) fail(`tp15: ${s5xx} respostas 5xx`);
    if (s429 > 0) fail(`tp15: ${s429} respostas 429 não esperadas`);
    if (total === 0 || errors / total > TP15_LIMITS.errorRate) fail(`tp15: taxa de erro ${out.errorRate} passa de ${TP15_LIMITS.errorRate}`);
    if (cross > 0) fail(`tp15: ${cross} ids de outra equipe nas respostas`);
    return out;
  }, { seedFn: (url) => seedTp15(url, (m) => console.log(m)), apiEnv: { WEB_SHARED_SECRET: webKey } });
}

const scenarios = { sync, read, write, tp15 };
const name = process.argv[2];
if (!scenarios[name]) {
  console.error(`uso: node scripts/loadtest.mjs <${Object.keys(scenarios).join('|')}>`);
  process.exit(2);
}
await scenarios[name]();
