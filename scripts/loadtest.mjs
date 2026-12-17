#!/usr/bin/env node
// Teste de carga da API (HIST-ET-018). Uso: node scripts/loadtest.mjs sync
// A HIST-ET-020 acrescenta os cenários de leitura e escrita neste arquivo.
//
// Cenário `sync`: cria 1 sessão e 99 séries (100 operações) e envia o lote duas vezes para POST /v1/sync/batch.
// Imprime { firstMs, secondMs, rowsInDb } e sai com código 1 se:
//   - o segundo envio criar linha a mais;
//   - alguma resposta não for `applied` no primeiro envio e `duplicate` no segundo;
//   - firstMs + secondMs passar de 60000.
// A API é a de LOADTEST_API (padrão http://127.0.0.1:4310). O banco é o de MIGRATION_DATABASE_URL (de .dev/secrets.env), só para criar o aluno de teste:
// o script RECUSA bancos cujo nome não comece com `evo_dev` ou `evo_test`, e nunca roda contra produção. Os dados que ele cria são apagados no fim (o script não grava em tabela de só inserção, como `audit_log` e `terms_acceptances`).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadEnv } from './lib/env.mjs';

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

const scenarios = { sync };
const name = process.argv[2];
if (!scenarios[name]) {
  console.error(`uso: node scripts/loadtest.mjs <${Object.keys(scenarios).join('|')}>`);
  process.exit(2);
}
await scenarios[name]();
