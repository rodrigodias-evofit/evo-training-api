#!/usr/bin/env node
// Semente do ensaio de volta de versão (HIST-ET-020). Grava duas equipes (A e B) com o papel evo_migrator (ignora a RLS).
// Cada equipe: usuários, sessão de login, aceites, convite, vínculo, exercício, ficha, marca, autorização, pedido de IA,
// uma semana com árvore completa publicada, um PDF pronto, uma sessão de treino com 3 séries, um alerta de dor e auditoria.
// A HIST-ET-024 e a HIST-ET-028 acrescentam passos ao array `steps`, no fim. Só pessoas fictícias.
// Uso direto: MIGRATION_DATABASE_URL=<banco de teste> node scripts/seed-rollback.mjs
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

const hash = () => createHash('sha256').update(randomBytes(32)).digest();

async function identity(c, t) {
  await c.query('INSERT INTO teams (id, name, name_key) VALUES ($1, $2, $3)', [t.tenantId, t.name, t.name.toLowerCase()]);
  for (const [key, isAdmin, isCoach, isAthlete] of [['admin', true, false, false], ['coach', false, true, false], ['athlete', false, false, true]]) {
    await c.query(
      `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date) VALUES ($1, $2, $3, $4, 'x', $5, $6, $7, $8)`,
      [t[key], t.tenantId, `${key}-${t.suffix}@exemplo.test`, `${key === 'athlete' ? 'Aluno' : key === 'coach' ? 'Treinador' : 'Admin'} Exemplo ${t.suffix.toUpperCase()}`, isAdmin, isCoach, isAthlete, isAthlete ? '1990-01-01' : null],
    );
    await c.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [t.tenantId, t[key], hash()]);
    for (const kind of ['terms', 'privacy']) await c.query('INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, $3, 1)', [t.tenantId, t[key], kind]);
  }
  await c.query(`INSERT INTO invites (tenant_id, email, is_coach, token_hash, expires_at, created_by) VALUES ($1, $2, true, $3, now() + interval '72 hours', $4)`, [
    t.tenantId, `convite-${t.suffix}@exemplo.test`, hash(), t.admin,
  ]);
  await c.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, t.athlete, t.coach, t.admin]);
}

async function profile(c, t) {
  t.exerciseId = (await c.query(
    `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, created_by)
     VALUES ($1, $2, $3, $4, 'squat', 'strength', 'agachamento exemplo execucao', ARRAY['knee','hip'], $5) RETURNING id`,
    [t.tenantId, `agachamento_exemplo_${t.suffix}`, `Agachamento Exemplo ${t.suffix.toUpperCase()}`, `agachamento exemplo ${t.suffix}`, t.coach],
  )).rows[0].id;
  await c.query(`INSERT INTO athlete_profiles (tenant_id, athlete_id, goal, level, days_per_week, minutes_per_session, updated_by) VALUES ($1, $2, 'general', 'beginner', 3, 60, $3)`, [t.tenantId, t.athlete, t.coach]);
  await c.query(`INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code) VALUES ($1, $2, 'dumbbell')`, [t.tenantId, t.athlete]);
  await c.query(`INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, 100, '2026-01-05', 'tested')`, [t.tenantId, t.athlete, t.exerciseId]);
  await c.query(`INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision, decided_at) VALUES ($1, $2, 'health_diary', 1, 'granted', clock_timestamp())`, [t.tenantId, t.athlete]);
}

async function ai(c, t) {
  await c.query(
    `INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, period) VALUES ($1, 'week', $2, $3, 'queued', 150000, '2000-01')`,
    [t.tenantId, t.coach, t.athlete],
  );
  await c.query(`INSERT INTO ai_budget_periods (tenant_id, period, limit_micro, reserved_micro, spent_micro) VALUES ($1, '2000-01', 20000000, 150000, 0)`, [t.tenantId]);
}

/** Semana com 2 dias, 2 blocos por dia e 2 itens por bloco. Nasce rascunho (a árvore publicada é imutável, HIST-ET-015) e é publicada no fim. */
async function week(c, t) {
  const weekId = (await c.query(`INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, '2027-03-01') RETURNING id`, [t.tenantId, t.athlete, t.coach])).rows[0].id;
  t.versionId = (await c.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $4, now(), now()) RETURNING id`,
    [t.tenantId, weekId, t.coach, t.admin],
  )).rows[0].id;
  t.itemIds = [];
  for (let d = 1; d <= 2; d++) {
    const day = (await c.query('INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, $3, 1) RETURNING id', [t.tenantId, t.versionId, d])).rows[0].id;
    for (const [pos, kind] of [[0, 'warmup'], [1, 'strength']]) {
      const block = (await c.query('INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, $3, $4) RETURNING id', [t.tenantId, day, pos, kind])).rows[0].id;
      for (let i = 0; i < 2; i++) {
        t.itemIds.push((await c.query(
          `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, origin) VALUES ($1, $2, $3, $4, 3, 8, 'none', 'coach') RETURNING id`,
          [t.tenantId, block, i, t.exerciseId],
        )).rows[0].id);
      }
    }
  }
  await c.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [t.versionId]);
}

async function pdf(c, t) {
  await c.query(
    `INSERT INTO pdf_artifacts (tenant_id, kind, week_version_id, status, storage_key, file_name, bytes, pages, generated_at)
     VALUES ($1, 'week', $2, 'ready', $3, 'Aluno_Exemplo_Sem_1.pdf', 100, 6, now())`,
    [t.tenantId, t.versionId, `${t.tenantId}/pdf/${randomUUID()}.pdf`],
  );
}

/** A nota em texto puro só existe até a migração 032 (texto de saúde cifrado na aplicação). Depois dela, a semente grava sem nota. */
async function hasPlainNote(c, table) {
  return (await c.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'note'`, [table])).rowCount > 0;
}

async function training(c, t) {
  const sNote = await hasPlainNote(c, 'workout_sessions');
  const pNote = await hasPlainNote(c, 'pain_alerts');
  const session = (await c.query(
    `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at, finished_at, effort_rpe${sNote ? ', note' : ''})
     VALUES ($1, $2, $3, $4, 1, $5, '2027-03-01T10:00:00Z', '2027-03-01T11:00:00Z', 7${sNote ? ", 'Anotação de exemplo'" : ''}) RETURNING id`,
    [randomUUID(), t.tenantId, t.athlete, t.versionId, randomUUID()],
  )).rows[0].id;
  for (let n = 1; n <= 3; n++) {
    await c.query(
      `INSERT INTO workout_sets (id, tenant_id, athlete_id, session_id, week_item_id, exercise_id, set_no, load_kg, reps, rpe, done, performed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 60, 8, 7, true, '2027-03-01T10:20:00Z')`,
      [randomUUID(), t.tenantId, t.athlete, session, t.itemIds[2], t.exerciseId, n],
    );
  }
  await c.query(`INSERT INTO pain_alerts (id, tenant_id, athlete_id, session_id, exercise_id${pNote ? ', note' : ''}) VALUES ($1, $2, $3, $4, $5${pNote ? ", 'Dor ao descer'" : ''})`, [
    randomUUID(), t.tenantId, t.athlete, session, t.exerciseId,
  ]);
}

async function audit(c, t) {
  for (const action of ['auth.logout', 'week.approve']) {
    await c.query(`INSERT INTO audit_log (tenant_id, actor_kind, actor_user_id, action, meta) VALUES ($1, 'user', $2, $3, '{}')`, [t.tenantId, t.coach, action]);
  }
}

/** Existe a tabela? O banco pode estar numa etiqueta anterior à que a criou (rollback-check desce até a etiqueta atual antes da semente). */
const hasTable = async (c, name) => (await c.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`public.${name}`])).rows[0].ok;

/** HIST-ET-025 (v0.7.0): 3 medidas por aluno. Some na descida para a v0.6.0. */
async function evolution(c, t) {
  if (!(await hasTable(c, 'body_measurements'))) return;
  for (const [day, kg] of [['2027-03-01', 80.5], ['2027-03-08', 79.8], ['2027-03-15', 79.1]]) {
    await c.query(
      'INSERT INTO body_measurements (id, tenant_id, athlete_id, measured_on, weight_kg, waist_cm) VALUES ($1, $2, $3, $4, $5, 88.0)',
      [randomUUID(), t.tenantId, t.athlete, day, kg],
    );
  }
}

// HIST-ET-027 (direitos do titular), só depois da migração 202701010027: um pedido de exportação já vencido e um pedido de apagamento
// que falhou (estados finais; nenhum arquivo no armazenamento). A descida para a v0.6.0 apaga as duas tabelas (docs/rollback.md, seção 3).
async function privacy(c, t) {
  if (!(await hasTable(c, 'deletion_requests'))) return;
  await c.query(
    `INSERT INTO export_requests (id, tenant_id, user_id, status, expires_at, created_at, updated_at) VALUES ($1, $2, $3, 'expired', '2027-03-03', '2027-03-01', '2027-03-03')`,
    [randomUUID(), t.tenantId, t.athlete],
  );
  await c.query(
    `INSERT INTO deletion_requests (id, tenant_id, user_id, status, failure_code, created_at, updated_at) VALUES ($1, $2, $3, 'failed', 'rest', '2027-03-01', '2027-03-01')`,
    [randomUUID(), t.tenantId, t.athlete],
  );
}

/** Cada história acrescenta um passo aqui, no fim. */
export const steps = [identity, profile, ai, week, pdf, training, audit, evolution, privacy];

const team = (name, suffix) => ({ name, suffix, tenantId: randomUUID(), admin: randomUUID(), coach: randomUUID(), athlete: randomUUID() });

/** Grava as duas equipes no banco da URL (papel evo_migrator) e devolve os ids. */
export async function seedRollback(migratorUrl) {
  const teams = { A: team('Equipe Exemplo', 'a'), B: team('Equipe Exemplo B', 'b') };
  const c = new pg.Client({ connectionString: migratorUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    for (const t of Object.values(teams)) for (const step of steps) await step(c, t);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
  return teams;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url || !/\/evo_(rollback|test)_/.test(url)) {
    console.error('seed-rollback: só roda num banco evo_rollback_* ou evo_test_* (MIGRATION_DATABASE_URL)');
    process.exit(1);
  }
  const t = await seedRollback(url);
  console.log(`seed-rollback: ok (equipes ${t.A.tenantId} e ${t.B.tenantId})`);
}
