#!/usr/bin/env node
// Dados das medições de carga. Grava, direto por SQL com o papel evo_migrator, num banco de teste próprio (`evo_load`).
//
// `seedLoad` (RNF-3, HIST-ET-020): 1 equipe, 1 treinador (com 4 sessões abertas), 50 alunos e 200 semanas publicadas (4 por aluno),
// cada uma com 5 dias e 8 itens por dia (2 blocos de 4 itens). Cada aluno ganha também uma sessão de treino, para o cenário `write`.
//
// `seedTp15` (TP-15, HIST-ET-028): 20 equipes, cada uma com 1 administrador, 1 treinador e 100 alunos (2.000 alunos e 20 treinadores),
// 1 semana publicada por aluno (a da semana corrente), 25 sessões de histórico por aluno (50.000) com 20 séries cada
// (1.000.000 de linhas em `workout_sets`), gravadas em lotes de 10.000 linhas por INSERT ... SELECT no próprio servidor,
// e 3 sessões vazias por aluno para as escritas do teste. As autorizações (a) health e (f) health_diary ficam concedidas.
// A senha de todos é a mesma, sorteada a cada execução e guardada só na memória, com hash Argon2 feito uma vez (o login do teste é o real, pela rota 1).
//
// Uso direto: MIGRATION_DATABASE_URL=<url do banco evo_load> node scripts/seed-load.mjs [tp15]
// O script RECUSA banco cujo nome não seja `evo_load`. As pessoas são fictícias ("Aluno Exemplo 0001", aluno0001@exemplo.test).
import argon2 from 'argon2';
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
    await c.query('INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, $3, (SELECT max(version) FROM consent_texts WHERE kind = $3))', [tenantId, id, kind]);
  }
}

/** Uma semana publicada: a versão nasce rascunho, a árvore é gravada e só depois a versão é publicada (a árvore publicada é imutável). */
export async function addWeek(c, ctx, athleteId, startDate) {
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

// ---------------------------------------------------------------------------------------------
// TP-15 (HIST-ET-028)
export const TP15 = { TEAMS: 20, ATHLETES_PER_TEAM: 100, HISTORY_SESSIONS: 25, SETS_PER_SESSION: 20, WRITE_SESSIONS: 3, BATCH_ROWS: 10_000 };

/** Segunda-feira da semana corrente no fuso da equipe (AAAA-MM-DD). */
function currentMonday(timeZone = 'America/Sao_Paulo') {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Cenário TP-15. Devolve as contas (e-mail e equipe), os ids de cada equipe (para conferir dado cruzado) e as sessões vazias de escrita.
 * As equipes são gravadas uma por transação; as séries, em lotes de BATCH_ROWS linhas.
 */
export async function seedTp15(url, log = () => undefined) {
  const dbName = new URL(url).pathname.slice(1);
  if (dbName !== LOAD_DB) throw new Error(`banco recusado: ${dbName}. O seed-load só grava em ${LOAD_DB}.`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const senha = randomBytes(18).toString('base64url'); // nova a cada execução, só na memória
  const hash = await argon2.hash(senha);
  const monday = currentMonday();
  const teams = [];
  try {
    let athleteNo = 0;
    for (let t = 1; t <= TP15.TEAMS; t++) {
      const n = String(t).padStart(2, '0');
      await c.query('BEGIN');
      const tenantId = randomUUID();
      const adminId = randomUUID();
      const coachId = randomUUID();
      await c.query('INSERT INTO teams (id, name, name_key) VALUES ($1, $2, $3)', [tenantId, `Equipe Carga ${n}`, `equipe carga ${n}`]);
      const user = async (id, email, name, roles) => {
        await c.query(
          `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [id, tenantId, email, name, hash, roles.admin ?? false, roles.coach ?? false, roles.athlete ?? false, roles.athlete ? '1990-01-01' : null],
        );
        await c.query(`INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, 'terms', (SELECT max(version) FROM consent_texts WHERE kind = 'terms')), ($1, $2, 'privacy', (SELECT max(version) FROM consent_texts WHERE kind = 'privacy'))`, [tenantId, id]);
      };
      await user(adminId, `admin${n}@exemplo.test`, `Administrador Exemplo ${n}`, { admin: true });
      await user(coachId, `treinador${n}@exemplo.test`, `Treinador Exemplo ${n}`, { coach: true });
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
      for (let a = 0; a < TP15.ATHLETES_PER_TEAM; a++) {
        athleteNo += 1;
        const m = String(athleteNo).padStart(4, '0');
        const id = randomUUID();
        await user(id, `aluno${m}@exemplo.test`, `Aluno Exemplo ${m}`, { athlete: true });
        await c.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [tenantId, id, coachId, adminId]);
        await c.query(
          `INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision) VALUES ($1, $2, 'health', (SELECT max(version) FROM consent_texts WHERE kind = 'health'), 'granted'), ($1, $2, 'health_diary', (SELECT max(version) FROM consent_texts WHERE kind = 'health_diary'), 'granted')`,
          [tenantId, id],
        );
        const week = await addWeek(c, ctx, id, monday);
        athletes.push({ id, email: `aluno${m}@exemplo.test`, versionId: week.versionId, weekId: week.weekId, items: week.items.slice(0, 4) });
      }
      // 25 sessões de histórico por aluno, nos 25 dias anteriores; e 3 sessões vazias de hoje para as escritas
      await c.query(
        `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at, finished_at)
         SELECT gen_random_uuid(), $1, a.athlete_id, a.version_id, 1 + (g % 5), gen_random_uuid(), now() - (g + 1) * interval '1 day', now() - (g + 1) * interval '1 day' + interval '1 hour'
           FROM unnest($2::uuid[], $3::uuid[]) AS a(athlete_id, version_id), generate_series(0, $4::int - 1) AS g`,
        [tenantId, athletes.map((x) => x.id), athletes.map((x) => x.versionId), TP15.HISTORY_SESSIONS],
      );
      for (const a of athletes) {
        a.writeSessions = [];
        for (let k = 0; k < TP15.WRITE_SESSIONS; k++) {
          const sid = randomUUID();
          await c.query(
            `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at) VALUES ($1, $2, $3, $4, 1, $5, now() - interval '2 hours')`,
            [sid, tenantId, a.id, a.versionId, randomUUID()],
          );
          a.writeSessions.push(sid);
        }
      }
      await c.query('COMMIT');
      teams.push({ tenantId, adminId, coachId, coachEmail: `treinador${n}@exemplo.test`, exercises, athletes });
      log(`equipe ${n}: 100 alunos e ${100 * TP15.HISTORY_SESSIONS} sessões`);
    }
    // 1.000.000 de séries: 20 por sessão de histórico, em lotes de 10.000 linhas (500 sessões por lote)
    await c.query(`CREATE TEMP TABLE load_items (athlete_id uuid, k int, item_id uuid, exercise_id uuid)`);
    for (const t of teams) {
      for (const a of t.athletes) {
        await c.query('INSERT INTO load_items SELECT $1, k - 1, i, e FROM unnest($2::uuid[], $3::uuid[]) WITH ORDINALITY AS x(i, e, k)', [a.id, a.items.map((i) => i.id), a.items.map((i) => i.exerciseId)]);
      }
    }
    await c.query(
      `CREATE TEMP TABLE load_sessions AS
         SELECT row_number() OVER (ORDER BY s.id) AS rn, s.id, s.tenant_id, s.athlete_id, s.started_at
           FROM workout_sessions s WHERE s.finished_at IS NOT NULL`,
    );
    const total = Number((await c.query('SELECT count(*) AS n FROM load_sessions')).rows[0].n);
    const perBatch = TP15.BATCH_ROWS / TP15.SETS_PER_SESSION;
    let sets = 0;
    for (let lo = 1; lo <= total; lo += perBatch) {
      const r = await c.query(
        `INSERT INTO workout_sets (id, tenant_id, athlete_id, session_id, week_item_id, exercise_id, set_no, load_kg, reps, rpe, done, performed_at)
         SELECT gen_random_uuid(), s.tenant_id, s.athlete_id, s.id, li.item_id, li.exercise_id, (g / 4) + 1, 60, 8, 7, true, s.started_at + g * interval '1 minute'
           FROM load_sessions s
           CROSS JOIN generate_series(0, $3::int - 1) AS g
           JOIN load_items li ON li.athlete_id = s.athlete_id AND li.k = g % 4
          WHERE s.rn BETWEEN $1 AND $2`,
        [lo, lo + perBatch - 1, TP15.SETS_PER_SESSION],
      );
      sets += r.rowCount;
    }
    await c.query('ANALYZE');
    log(`séries: ${sets}`);
    return { teams, sets, sessions: total, password: senha };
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
    if (process.argv[2] === 'tp15') {
      const s = await seedTp15(url, (m) => console.error(m));
      console.log(JSON.stringify({ teams: s.teams.length, sessions: s.sessions, sets: s.sets }));
    } else {
      const s = await seedLoad(url);
      console.log(JSON.stringify({ athletes: s.athletes.length, weeks: s.versionIds.length }));
    }
  } catch (e) {
    console.error(e.message.startsWith('banco recusado') ? e.message : `seed-load falhou (${e.code ?? e.name})`);
    process.exit(1);
  }
}
