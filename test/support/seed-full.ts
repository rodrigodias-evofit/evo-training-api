// Cenário completo de duas equipes, criado pelo papel evo_migrator (BYPASSRLS).
// Cada história seguinte acrescenta uma função ao array `seedSteps`, no fim.
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { ARGON2_OPTIONS } from '../../src/modules/identity/app/password.service.js';
import { newToken } from '../../src/platform/crypto/token.js';
import { sealHealth } from './health-text.js';

export const TEST_PASSWORD = 'senha-de-teste-10';

export interface TeamSeed {
  tenantId: string;
  name: string;
  adminId: string;
  coachId: string;
  athleteId: string;
  tokens: { admin: string; coach: string; athlete: string }; // "<tenantId>.<segredo>" prontos para Authorization
  sessionIds: { admin: string; coach: string; athlete: string };
  emails: { admin: string; coach: string; athlete: string };
  ids: Record<string, string>; // ids criados pelas histórias seguintes
}
export type SeedStep = (admin: pg.Client, team: TeamSeed) => Promise<void>; // admin = evo_migrator

let cachedHash: Promise<string> | undefined;
/** Hash Argon2 calculado uma vez e reaproveitado. */
export const testPasswordHash = (): Promise<string> => (cachedHash ??= argon2.hash(TEST_PASSWORD, ARGON2_OPTIONS));

async function seedIdentity(c: pg.Client, t: TeamSeed): Promise<void> {
  const suffix = t.name.endsWith('A') ? 'a' : 'b';
  const hash = await testPasswordHash();
  await c.query('INSERT INTO teams (id, name, name_key, accent_hex) VALUES ($1, $2, $3, $4)', [
    t.tenantId, t.name, t.name.toLowerCase(), suffix === 'a' ? '#1A73E8' : '#E8710A',
  ]);
  const users: Array<[keyof TeamSeed['tokens'], string, boolean, boolean, boolean, string | null]> = [
    ['admin', t.adminId, true, false, false, null],
    ['coach', t.coachId, false, true, false, null],
    ['athlete', t.athleteId, false, false, true, '1990-01-01'],
  ];
  for (const [role, id, isAdmin, isCoach, isAthlete, birth] of users) {
    await c.query(
      `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, t.tenantId, t.emails[role], `${role} ${suffix}`, hash, isAdmin, isCoach, isAthlete, birth],
    );
    const { token, hash: tokenHash } = newToken(t.tenantId);
    t.tokens[role] = token;
    const s = await c.query(
      `INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at)
       VALUES ($1, $2, $3, 'web', now() + interval '180 days') RETURNING id`,
      [t.tenantId, id, tokenHash],
    );
    t.sessionIds[role] = s.rows[0].id;
    for (const kind of ['terms', 'privacy']) {
      await c.query('INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, $3, (SELECT max(version) FROM consent_texts WHERE kind = $3))', [t.tenantId, id, kind]);
    }
  }
  await c.query(
    `INSERT INTO audit_log (tenant_id, actor_kind, actor_user_id, action, meta) VALUES ($1, 'user', $2, 'auth.logout', $3)`,
    [t.tenantId, t.adminId, JSON.stringify({ sessionId: t.sessionIds.admin })],
  );
  // Registro de acesso (migração 030). 192.0.2.0/24 é faixa de documentação (RFC 5737), nunca um IP real.
  await c.query(`INSERT INTO access_ip_log (tenant_id, user_id, ip) VALUES ($1, $2, '192.0.2.10')`, [t.tenantId, t.adminId]);
}

async function seedTeamsInvites(c: pg.Client, t: TeamSeed): Promise<void> {
  const inv = await c.query(
    `INSERT INTO invites (tenant_id, email, is_coach, token_hash, expires_at, created_by)
     VALUES ($1, $2, true, $3, now() + interval '72 hours', $4) RETURNING id`,
    [t.tenantId, `convite-${t.name.slice(-1).toLowerCase()}@exemplo.test`, newToken(t.tenantId).hash, t.adminId],
  );
  t.ids.inviteId = inv.rows[0].id;
  await c.query(`INSERT INTO password_resets (tenant_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')`, [
    t.tenantId, t.coachId, newToken(t.tenantId).hash,
  ]);
  await c.query(
    `INSERT INTO idempotency_keys (tenant_id, user_id, key, request_hash, state, expires_at) VALUES ($1, $2, $3, $4, 'running', now() + interval '24 hours')`,
    [t.tenantId, t.adminId, randomUUID(), newToken(t.tenantId).hash],
  );
}

/** Segundo treinador (sem aluno), usuário administrador e treinador (sem vínculo) e o vínculo do aluno com o treinador principal. */
async function seedLinks(c: pg.Client, t: TeamSeed): Promise<void> {
  const suffix = t.name.endsWith('A') ? 'a' : 'b';
  const hash = await testPasswordHash();
  const extra: Array<[string, string, string, boolean, boolean]> = [
    ['otherCoach', 'Treinador Exemplo Dois', `coach2-${suffix}@exemplo.test`, false, true],
    ['adminCoach', 'Admin Treinador Exemplo', `admcoach-${suffix}@exemplo.test`, true, true],
  ];
  for (const [key, name, email, isAdmin, isCoach] of extra) {
    const id = randomUUID();
    await c.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
      id, t.tenantId, email, name, hash, isAdmin, isCoach,
    ]);
    const { token, hash: tokenHash } = newToken(t.tenantId);
    await c.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '180 days')`, [
      t.tenantId, id, tokenHash,
    ]);
    for (const kind of ['terms', 'privacy']) {
      await c.query('INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, $3, (SELECT max(version) FROM consent_texts WHERE kind = $3))', [t.tenantId, id, kind]);
    }
    t.ids[`${key}Id`] = id;
    t.ids[`${key}Token`] = token;
    t.ids[`${key}Email`] = email;
  }
  await c.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, t.athleteId, t.coachId, t.adminId]);
}

/** Dois exercícios da equipe (o primeiro exige `barbell`), o equipamento e o substituto do primeiro. */
async function seedCatalogRows(c: pg.Client, t: TeamSeed): Promise<void> {
  const suffix = t.name.endsWith('A') ? 'a' : 'b';
  const mk = async (slug: string, name: string) =>
    (await c.query(
      `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, created_by)
       VALUES ($1, $2, $3, $4, 'squat', 'strength', $5, ARRAY['knee','hip'], $6) RETURNING id`,
      [t.tenantId, slug, name, name.toLowerCase(), `${slug.replace(/_/g, ' ')} execucao`, t.coachId],
    )).rows[0].id as string;
  const withBar = await mk(`agachamento_exemplo_${suffix}`, `Agachamento Exemplo ${suffix.toUpperCase()}`);
  const free = await mk(`livre_exemplo_${suffix}`, `Livre Exemplo ${suffix.toUpperCase()}`);
  await c.query(`INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES ($1, $2, 'barbell')`, [t.tenantId, withBar]);
  await c.query(
    `INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES ($1, $2, 'barbell', $3)`,
    [t.tenantId, withBar, free],
  );
  t.ids.exerciseId = withBar;
  t.ids.exerciseFreeId = free;
}

/**
 * Grava uma decisão de autorização como evo_migrator (ignora a RLS). Cada chamada fica depois da anterior do mesmo tipo.
 * Sem `textVersion`, usa a versão vigente do texto no banco (a mais alta de consent_texts para o tipo).
 */
export async function grantConsent(
  c: pg.Client, tenantId: string, athleteId: string, kind: string, decision: 'granted' | 'declined' | 'revoked' = 'granted', textVersion?: number,
): Promise<void> {
  await c.query(
    `INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision, decided_at)
     VALUES ($1, $2, $3, COALESCE($4::int, (SELECT max(version) FROM consent_texts WHERE kind = $3)), $5, GREATEST(clock_timestamp(), COALESCE((SELECT max(decided_at) + interval '1 millisecond' FROM consents WHERE athlete_id = $2 AND kind = $3), '-infinity')))`,
    [tenantId, athleteId, kind, textVersion ?? null, decision],
  );
}

/** Uma decisão `granted` do aluno de cada equipe (fixture de isolamento de `consents`). */
async function seedConsents(c: pg.Client, t: TeamSeed): Promise<void> {
  await grantConsent(c, t.tenantId, t.athleteId, 'health_diary');
}

/** Uma linha de cada tabela da ficha por equipe (fixture de isolamento): perfil, equipamento, marca e lesão (região ombro, sem padrão). */
async function seedProfile(c: pg.Client, t: TeamSeed): Promise<void> {
  await c.query(`INSERT INTO athlete_profiles (tenant_id, athlete_id, goal, level, days_per_week, minutes_per_session, updated_by) VALUES ($1, $2, 'general', 'beginner', 3, 60, $3)`, [t.tenantId, t.athleteId, t.coachId]);
  await c.query(`INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code) VALUES ($1, $2, 'dumbbell')`, [t.tenantId, t.athleteId]);
  await c.query(`INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, 100, '2026-01-05', 'tested')`, [t.tenantId, t.athleteId, t.ids.exerciseId]);
  await c.query(`INSERT INTO injuries (tenant_id, athlete_id, region, pattern_code, status, started_on, recorded_by) VALUES ($1, $2, 'shoulder', NULL, 'active', '2026-01-05', $3)`, [t.tenantId, t.athleteId, t.coachId]);
}

/** HIST-ET-012: um pedido de IA e um período de orçamento por equipe. */
async function seedAi(c: pg.Client, t: TeamSeed): Promise<void> {
  const r = await c.query(
    `INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, period)
     VALUES ($1, 'week', $2, $3, 'queued', 150000, '2000-01') RETURNING id`,
    [t.tenantId, t.coachId, t.athleteId],
  );
  t.ids.aiRequestId = r.rows[0].id;
  await c.query(`INSERT INTO ai_budget_periods (tenant_id, period, limit_micro, reserved_micro, spent_micro) VALUES ($1, '2000-01', 20000000, 150000, 0)`, [t.tenantId]);
}

/** HIST-ET-013: uma semana por equipe, com versão publicada, um dia, um bloco e um item (fixture de isolamento da árvore). */
async function seedWeeks(c: pg.Client, t: TeamSeed): Promise<void> {
  const week = (await c.query(`INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, '2027-03-01') RETURNING id`, [t.tenantId, t.athleteId, t.coachId])).rows[0].id as string;
  const ver = (await c.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $4, now(), now()) RETURNING id`,
    [t.tenantId, week, t.coachId, t.adminId],
  )).rows[0].id as string; // nasce rascunho: a árvore de versão publicada é imutável (HIST-ET-015)
  const day = (await c.query(`INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, 1, 1) RETURNING id`, [t.tenantId, ver])).rows[0].id as string;
  const block = (await c.query(`INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id`, [t.tenantId, day])).rows[0].id as string;
  const item = (await c.query(
    `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, origin) VALUES ($1, $2, 0, $3, 3, 8, 'none', 'coach') RETURNING id`,
    [t.tenantId, block, t.ids.exerciseId],
  )).rows[0].id as string;
  await c.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [ver]);
  Object.assign(t.ids, { weekId: week, weekVersionId: ver, weekDayId: day, weekBlockId: block, weekItemId: item });
}

/** HIST-ET-017: um PDF pronto por equipe, ligado à versão publicada do seedWeeks (fixture de isolamento). */
async function seedPdf(c: pg.Client, t: TeamSeed): Promise<void> {
  const id = (await c.query(
    `INSERT INTO pdf_artifacts (tenant_id, kind, week_version_id, status, storage_key, file_name, bytes, pages, generated_at)
     VALUES ($1, 'week', $2, 'ready', $3, 'Aluno_Exemplo_Sem_1.pdf', 100, 6, now()) RETURNING id`,
    [t.tenantId, t.ids.weekVersionId, `${t.tenantId}/pdf/${randomUUID()}.pdf`],
  )).rows[0].id as string;
  Object.assign(t.ids, { pdfArtifactId: id });
}

/** HIST-ET-018: uma sessão, uma série e um alerta de dor por equipe (fixture de isolamento e da varredura de saúde). A autorização `health` NÃO é concedida aqui. */
async function seedTraining(c: pg.Client, t: TeamSeed): Promise<void> {
  const sid = randomUUID();
  const session = (await c.query(
    `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at, finished_at, effort_rpe, note_enc)
     VALUES ($1, $2, $3, $4, 1, $5, '2027-03-01T10:00:00Z', '2027-03-01T11:00:00Z', 7, $6) RETURNING id`,
    [sid, t.tenantId, t.athleteId, t.ids.weekVersionId, randomUUID(), sealHealth('workout_sessions', t.tenantId, sid, 'Anotação de exemplo')],
  )).rows[0].id as string;
  const set = (await c.query(
    `INSERT INTO workout_sets (id, tenant_id, athlete_id, session_id, week_item_id, exercise_id, set_no, load_kg, reps, rpe, done, performed_at)
     VALUES ($1, $2, $3, $4, $5, $6, 1, 60, 8, 7, true, '2027-03-01T10:20:00Z') RETURNING id`,
    [randomUUID(), t.tenantId, t.athleteId, session, t.ids.weekItemId, t.ids.exerciseId],
  )).rows[0].id as string;
  const pain = (note: string) => {
    const id = randomUUID();
    return c.query(`INSERT INTO pain_alerts (id, tenant_id, athlete_id, session_id, exercise_id, note_enc) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [
      id, t.tenantId, t.athleteId, session, t.ids.exerciseId, sealHealth('pain_alerts', t.tenantId, id, note),
    ]);
  };
  const alert = (await pain('Dor ao descer')).rows[0].id as string;
  // O segundo alerta serve à varredura da fila (rota 67); o primeiro, à marcação como visto (rota 68). Um não altera o outro.
  const listAlert = (await pain('Dor ao subir')).rows[0].id as string;
  Object.assign(t.ids, { workoutSessionId: session, workoutSetId: set, painAlertId: alert, painAlertListId: listAlert });
}

/**
 * Turma com o aluno, um WOD publicado (com bloco, movimento e um resultado do aluno) e um rascunho (HIST-ET-021).
 * O WOD nasce rascunho e é publicado no fim: o banco recusa mexer em bloco de WOD publicado.
 */
async function seedWods(c: pg.Client, t: TeamSeed): Promise<void> {
  const suffix = t.name.endsWith('A') ? 'a' : 'b';
  const cohort = (await c.query(
    `INSERT INTO cohorts (tenant_id, name, name_key, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
    [t.tenantId, `Turma Exemplo ${suffix.toUpperCase()}`, `turma exemplo ${suffix}`, t.coachId],
  )).rows[0].id as string;
  await c.query('INSERT INTO cohort_members (tenant_id, cohort_id, athlete_id) VALUES ($1, $2, $3)', [t.tenantId, cohort, t.athleteId]);
  const mkWod = async (title: string, cohortId: string | null): Promise<string> => {
    const wod = (await c.query(
      `INSERT INTO wods (tenant_id, author_id, cohort_id, title, format, format_params, modality) VALUES ($1, $2, $3, $4, 'for_time', '{}', 'solo') RETURNING id`,
      [t.tenantId, t.coachId, cohortId, title],
    )).rows[0].id as string;
    const block = (await c.query(`INSERT INTO wod_blocks (tenant_id, wod_id, position, title) VALUES ($1, $2, 1, 'Parte única') RETURNING id`, [t.tenantId, wod])).rows[0].id as string;
    await c.query(`INSERT INTO wod_movements (tenant_id, block_id, position, exercise_id, reps) VALUES ($1, $2, 1, $3, 21)`, [t.tenantId, block, t.ids.exerciseFreeId]);
    return wod;
  };
  const published = await mkWod(`WOD Exemplo ${suffix.toUpperCase()}`, cohort);
  const draft = await mkWod(`Rascunho Exemplo ${suffix.toUpperCase()}`, cohort);
  await c.query(`UPDATE wods SET state = 'published', published_at = now() WHERE id = $1`, [published]);
  await c.query(
    `INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, performed_at) VALUES ($1, $2, $3, 'rx', 'time', 600000, now())`,
    [t.tenantId, published, t.athleteId],
  );
  t.ids.cohortId = cohort;
  t.ids.wodId = published;
  t.ids.draftWodId = draft;
}

/** HIST-ET-022: um PDF de WOD pronto por equipe, ligado ao WOD publicado do seedWods (fixture de isolamento da coluna `wod_id`). */
async function seedWodPdf(c: pg.Client, t: TeamSeed): Promise<void> {
  const id = (await c.query(
    `INSERT INTO pdf_artifacts (tenant_id, kind, wod_id, status, storage_key, file_name, bytes, pages, generated_at)
     VALUES ($1, 'wod', $2, 'ready', $3, 'WOD_Exemplo.pdf', 100, 1, now()) RETURNING id`,
    [t.tenantId, t.ids.wodId, `${t.tenantId}/pdf/${randomUUID()}.pdf`],
  )).rows[0].id as string;
  Object.assign(t.ids, { wodPdfArtifactId: id });
}

export const seedSteps: SeedStep[] = [seedIdentity, seedTeamsInvites, seedLinks, seedCatalogRows, seedConsents, seedProfile, seedAi, seedWeeks, seedPdf, seedTraining, seedWods, seedWodPdf]; // cada história acrescenta uma linha aqui, no fim

function emptyTeam(name: string, suffix: 'a' | 'b'): TeamSeed {
  return {
    tenantId: randomUUID(), name, adminId: randomUUID(), coachId: randomUUID(), athleteId: randomUUID(),
    tokens: { admin: '', coach: '', athlete: '' }, sessionIds: { admin: '', coach: '', athlete: '' },
    emails: { admin: `admin-${suffix}@exemplo.test`, coach: `coach-${suffix}@exemplo.test`, athlete: `aluno-${suffix}@exemplo.test` },
    ids: {},
  };
}

export async function seedFull(adminUrl: string): Promise<{ teamA: TeamSeed; teamB: TeamSeed }> {
  const teamA = emptyTeam('Equipe Exemplo A', 'a');
  const teamB = emptyTeam('Equipe Exemplo B', 'b');
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    for (const t of [teamA, teamB]) for (const step of seedSteps) await step(c, t);
  } finally {
    await c.end();
  }
  return { teamA, teamB };
}

// ---- HIST-ET-023 ----
/** Uma foto de refeição `active` e uma refeição com ela, por equipe (fixture de isolamento). O objeto não existe no armazenamento: ninguém o lê aqui. */
async function seedMediaMeals(c: pg.Client, t: TeamSeed): Promise<void> {
  const photoId = randomUUID();
  await c.query(
    `INSERT INTO photos (id, tenant_id, athlete_id, purpose, storage_key, bytes, width, height, sha256, dek_wrapped, nonce, key_version, status)
     VALUES ($1, $2, $3, 'meal', $4, 1000, 100, 80, $5, $6, $7, 1, 'active')`,
    [photoId, t.tenantId, t.athleteId, `${t.tenantId}/photos/${photoId}.bin`, Buffer.alloc(32, 1), Buffer.alloc(60, 2), Buffer.alloc(12, 3)],
  );
  const mealId = randomUUID();
  const meal = await c.query(
    `INSERT INTO meals (id, tenant_id, athlete_id, eaten_at, kind, description_enc, kcal, protein_g, carbs_g, fat_g, photo_id)
     VALUES ($1, $2, $3, '2027-01-04T12:00:00Z', 'lunch', $4, 600, 30, 70, 20, $5) RETURNING id`,
    [mealId, t.tenantId, t.athleteId, sealHealth('meals', t.tenantId, mealId, 'Refeição de exemplo'), photoId],
  );
  t.ids.photoId = photoId;
  t.ids.mealId = meal.rows[0].id;
}
seedSteps.push(seedMediaMeals);

// ---- HIST-ET-024 ----
/** Um pedido de IA de refeição (já acertado, no período de 2000-01) e uma análise `confirmed` da refeição do seed, por equipe (fixture de isolamento). */
async function seedMealAnalyses(c: pg.Client, t: TeamSeed): Promise<void> {
  const req = await c.query(
    `INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, cost_micro, period, finished_at)
     VALUES ($1, 'meal', $2, $2, 'succeeded', 30000, 0, '2000-01', now()) RETURNING id`,
    [t.tenantId, t.athleteId],
  );
  const analysisId = randomUUID();
  const a = await c.query(
    `INSERT INTO meal_analyses (id, tenant_id, meal_id, photo_id, ai_request_id, status, foods_enc, kcal_est, protein_est, carbs_est, fat_est, margin_pct, disclaimer_code)
     VALUES ($1, $2, $3, $4, $5, 'confirmed', $6, 300, 10, 50, 5, 25, 'ESTIMATE_CHECK_BEFORE_SAVE') RETURNING id`,
    [analysisId, t.tenantId, t.ids.mealId, t.ids.photoId, req.rows[0].id,
      sealHealth('meal_analyses', t.tenantId, analysisId, '[{"name":"Arroz","portion":"1 prato","kcal":300}]')],
  );
  t.ids.mealAiRequestId = req.rows[0].id;
  t.ids.mealAnalysisId = a.rows[0].id;
}
seedSteps.push(seedMealAnalyses);

// ---- HIST-ET-025 ----
/** Uma medida corporal por equipe (fixture de isolamento). Peso e cintura diferentes entre as equipes. */
async function seedMeasurements(c: pg.Client, t: TeamSeed): Promise<void> {
  const a = t.name.endsWith('A');
  const r = await c.query(
    `INSERT INTO body_measurements (tenant_id, athlete_id, measured_on, weight_kg, waist_cm) VALUES ($1, $2, '2027-01-04', $3, $4) RETURNING id`,
    [t.tenantId, t.athleteId, a ? 80.0 : 70.0, a ? 85.0 : 75.0],
  );
  t.ids.measurementId = r.rows[0].id;
}
seedSteps.push(seedMeasurements);

// ---- HIST-ET-027 ----
/**
 * Um pedido de exportação e um de apagamento por equipe (fixtures de isolamento). Ficam no treinador e em estado final
 * (`deleted` e `done`, criados no passado): não contam no limite de pedidos nem bloqueiam o aluno do seed, e a limpeza não os toca.
 */
async function seedPrivacy(c: pg.Client, t: TeamSeed): Promise<void> {
  const e = await c.query(
    `INSERT INTO export_requests (tenant_id, user_id, status, created_at, updated_at) VALUES ($1, $2, 'deleted', '2026-12-01', '2026-12-03') RETURNING id`,
    [t.tenantId, t.coachId],
  );
  t.ids.exportRequestId = e.rows[0].id;
  const d = await c.query(
    `INSERT INTO deletion_requests (tenant_id, user_id, status, created_at, updated_at, completed_at) VALUES ($1, $2, 'done', '2026-12-01', '2026-12-01', '2026-12-01') RETURNING id`,
    [t.tenantId, t.coachId],
  );
  t.ids.deletionRequestId = d.rows[0].id;
}
seedSteps.push(seedPrivacy);
