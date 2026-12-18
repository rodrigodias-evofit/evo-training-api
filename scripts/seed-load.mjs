#!/usr/bin/env node
// Dados da medição de RNF-3 (HIST-ET-020). Grava, direto por SQL com o papel evo_migrator, num banco de teste próprio:
// 1 equipe, 1 treinador (com 4 sessões abertas), 50 alunos e 200 semanas publicadas (4 por aluno), cada uma com 5 dias
// e 8 itens por dia (2 blocos de 4 itens). Cada aluno ganha também uma sessão de treino, para o cenário `write`.
// Uso direto: MIGRATION_DATABASE_URL=<url do banco evo_load> node scripts/seed-load.mjs
// O script RECUSA banco cujo nome não seja `evo_load`. As pessoas são fictícias ("Aluno Exemplo N").
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

export const LOAD_DB = 'evo_load';
export const ATHLETES = 50;
export const WEEKS_PER_ATHLETE = 4;
export const DAYS = 5;
export const ITEMS_PER_BLOCK = 4; // 2 blocos por dia: 8 itens por dia
export const COACH_SESSIONS = 4;
const EXERCISES = 10;

/** Token no formato da API: "<tenantId>.<segredo>", com o SHA-256 do segredo guardado em sessions.token_hash. */
function newToken(tenantId) {
  const secret = randomBytes(32).toString('base64url');
  return { token: `${tenantId}.${secret}`, hash: createHash('sha256').update(secret).digest() };
}

async function openSession(c, tenantId, userId) {
  const { token, hash } = newToken(tenantId);
  await c.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '2 hours')`, [tenantId, userId, hash]);
  return token;
}

async function addUser(c, tenantId, { id, email, name, isAdmin = false, isCoach = false, isAthlete = false }) {
  await c.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date) VALUES ($1, $2, $3, $4, 'x', $5, $6, $7, $8)`,
    [id, tenantId, email, name, isAdmin, isCoach, isAthlete, isAthlete ? '1990-01-01' : null],
  );
  for (const kind of ['terms', 'privacy']) {
    await c.query('INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, $3, 1)', [tenantId, id, kind]);
  }
}

/** Uma semana publicada: a versão nasce rascunho, a árvore é gravada e só depois a versão é publicada (a árvore publicada é imutável). */
async function addWeek(c, ctx, athleteId, startDate) {
  const { tenantId, coachId, adminId, exercises } = ctx;
  const week = (await c.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [tenantId, athleteId, coachId, startDate])).rows[0].id;
  const version = (await c.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $4, now(), now()) RETURNING id`,
    [tenantId, week, coachId, adminId],
  )).rows[0].id;
  const days = (await c.query(
    `INSERT INTO week_days (tenant_id, version_id, day_index, parts) SELECT $1, $2, d, 1 FROM generate_series(1, $3::int) AS d RETURNING id, day_index`,
    [tenantId, version, DAYS],
  )).rows;
  const dayIds = days.sort((a, b) => a.day_index - b.day_index).map((d) => d.id);
  const blocks = (await c.query(
    `INSERT INTO week_blocks (tenant_id, day_id, part, position, kind)
     SELECT $1, d.id, 1, b.pos, CASE b.pos WHEN 0 THEN 'strength' ELSE 'accessory' END
       FROM unnest($2::uuid[]) WITH ORDINALITY AS d(id, n), generate_series(0, 1) AS b(pos)
     RETURNING id, day_id, position`,
    [tenantId, dayIds],
  )).rows;
  const rows = [];
  for (const b of blocks) {
    const dayNo = dayIds.indexOf(b.day_id);
    for (let p = 0; p < ITEMS_PER_BLOCK; p++) rows.push([b.id, p, exercises[(dayNo * 2 + b.position * ITEMS_PER_BLOCK + p) % exercises.length]]);
  }
  const items = (await c.query(
    `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, origin)
     SELECT $1, r.block_id, r.pos, r.exercise_id, 3, 8, 'none', 'coach'
       FROM unnest($2::uuid[], $3::int[], $4::uuid[]) AS r(block_id, pos, exercise_id)
     RETURNING id, exercise_id`,
    [tenantId, rows.map((r) => r[0]), rows.map((r) => r[1]), rows.map((r) => r[2])],
  )).rows;
  await c.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [version]);
  return { weekId: week, versionId: version, items: items.map((i) => ({ id: i.id, exerciseId: i.exercise_id })) };
}

/** Grava o cenário inteiro numa transação. `url` é a do papel evo_migrator no banco evo_load. */
export async function seedLoad(url) {
  const dbName = new URL(url).pathname.slice(1);
  if (dbName !== LOAD_DB) throw new Error(`banco recusado: ${dbName}. O seed-load só grava em ${LOAD_DB}.`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenantId = randomUUID();
    const adminId = randomUUID();
    const coachId = randomUUID();
    await c.query('INSERT INTO teams (id, name, name_key) VALUES ($1, $2, $3)', [tenantId, 'Equipe Carga Exemplo', 'equipe carga exemplo']);
    await addUser(c, tenantId, { id: adminId, email: 'admin-carga@exemplo.test', name: 'Administrador Exemplo', isAdmin: true });
    await addUser(c, tenantId, { id: coachId, email: 'treinador-carga@exemplo.test', name: 'Treinador Exemplo', isCoach: true });
    const coachTokens = [];
    for (let i = 0; i < COACH_SESSIONS; i++) coachTokens.push(await openSession(c, tenantId, coachId));
    const exercises = [];
    for (let i = 1; i <= EXERCISES; i++) {
      exercises.push((await c.query(
        `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, created_by)
         VALUES ($1, $2, $3, $4, 'squat', 'strength', $5, ARRAY['hip'], $6) RETURNING id`,
        [tenantId, `carga_exemplo_${i}`, `Exercício Carga ${i}`, `exercicio carga ${i}`, `exercicio carga ${i} execucao`, coachId],
      )).rows[0].id);
    }
    const ctx = { tenantId, adminId, coachId, exercises };
    const athletes = [];
    const versionIds = [];
    for (let n = 1; n <= ATHLETES; n++) {
      const id = randomUUID();
      await addUser(c, tenantId, { id, email: `aluno-carga-${n}@exemplo.test`, name: `Aluno Exemplo ${n}`, isAthlete: true });
      await c.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [tenantId, id, coachId, adminId]);
      const weeks = [];
      for (let w = 0; w < WEEKS_PER_ATHLETE; w++) {
        const start = new Date(Date.UTC(2027, 0, 4 + 7 * w)).toISOString().slice(0, 10); // segundas-feiras a partir de 04/01/2027
        weeks.push(await addWeek(c, ctx, id, start));
      }
      versionIds.push(...weeks.map((w) => w.versionId));
      const sessionId = randomUUID();
      await c.query(
        `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at) VALUES ($1, $2, $3, $4, 1, $5, now() - interval '1 hour')`,
        [sessionId, tenantId, id, weeks[0].versionId, randomUUID()],
      );
      athletes.push({ id, token: await openSession(c, tenantId, id), sessionId, versionId: weeks[0].versionId, items: weeks[0].items });
    }
    await c.query('COMMIT');
    return { tenantId, coachId, coachTokens, athletes, versionIds };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('MIGRATION_DATABASE_URL ausente');
    process.exit(1);
  }
  try {
    const s = await seedLoad(url);
    console.log(JSON.stringify({ athletes: s.athletes.length, weeks: s.versionIds.length }));
  } catch (e) {
    console.error(e.message.startsWith('banco recusado') ? e.message : `seed-load falhou (${e.code ?? e.name})`);
    process.exit(1);
  }
}
