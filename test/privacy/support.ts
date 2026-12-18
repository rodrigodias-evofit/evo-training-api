/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Apoio dos testes da HIST-ET-027 (direitos do titular). Usa o mundo da HIST-ET-023: API inteira, armazenamento em pasta temporária e relógio
// ajustável. Pessoas fictícias; toda imagem vem de test/support/fake-image.ts e test/media/images.ts.
import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import { newToken } from '../../src/platform/crypto/token.js';
import { Db } from '../../src/platform/db/index.js';
import { pdfKey } from '../../src/platform/storage/index.js';
import { api } from '../support/app.js';
import { sealHealth } from '../support/health-text.js';
import { testPasswordHash, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { albumPhoto, grant } from '../body/album/support.js';
import { buildMediaWorld, link, openUrl, uploadMeal, type MediaWorld } from '../media/support.js';

export { TEST_PASSWORD };
export type PrivacyWorld = MediaWorld;
export const buildPrivacyWorld = buildMediaWorld;

/** Sentinelas do critério 7: texto e `jsonb` que não podem sobrar em lugar nenhum depois do apagamento. */
export const SENTINELS = {
  name: 'Aluno Exemplo',
  email: 'aluno.exemplo@exemplo.test',
  meal: 'refeicao-sentinela-7f3a',
  note: 'nota-sentinela-91bc',
  injury: 'lesao-sentinela-c2d4',
  pain: 'dor-sentinela-5e60',
} as const;

export interface Subject {
  id: string; token: string; sessionId: string; t: TeamSeed; email: string;
  ids: { mealPhotoId: string; albumPhotoId: string; mealId: string; analysisId: string; aiMealId: string; weekIds: string[]; versionIds: string[]; pdfIds: string[]; pdfKeys: string[] };
}

/** Sessão nova de um usuário existente. Devolve o token e o id da sessão. */
export async function session(w: PrivacyWorld, t: TeamSeed, userId: string): Promise<{ token: string; sessionId: string }> {
  const { token, hash } = newToken(t.tenantId);
  const r = await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day') RETURNING id`, [t.tenantId, userId, hash]);
  return { token, sessionId: r.rows[0].id as string };
}

/** Usuário fictício com a senha de teste (TEST_PASSWORD), termos aceitos e uma sessão. */
export async function person(
  w: PrivacyWorld, o: { t?: TeamSeed; role?: 'athlete' | 'coach' | 'admin'; name?: string; email?: string; link?: boolean; consents?: string[] } = {},
): Promise<{ id: string; token: string; sessionId: string; t: TeamSeed; email: string }> {
  const t = o.t ?? w.A;
  const role = o.role ?? 'athlete';
  const id = randomUUID();
  const email = o.email ?? `${id}@exemplo.test`;
  await w.admin.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, t.tenantId, email, o.name ?? 'Pessoa Exemplo', await testPasswordHash(), role === 'admin', role === 'coach', role === 'athlete', role === 'athlete' ? '1990-01-01' : null],
  );
  await w.admin.query(`INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, 'terms', 1), ($1, $2, 'privacy', 1)`, [t.tenantId, id]);
  if (role === 'athlete' && o.link !== false) {
    await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, id, t.coachId, t.adminId]);
  }
  const s = await session(w, t, id);
  const p = { id, ...s, t, email };
  for (const k of o.consents ?? []) await grant(w, p, k);
  return p;
}

/** Semana com uma versão no estado pedido (publicada ou arquivada), a árvore completa e um PDF pronto, com o objeto no armazenamento. */
async function week(w: PrivacyWorld, t: TeamSeed, athleteId: string, start: string, final: 'published' | 'archived', note: string) {
  const c = w.admin;
  const weekId = (await c.query(`INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id`, [t.tenantId, athleteId, t.coachId, start])).rows[0].id as string;
  const ver = (await c.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $4, now(), now()) RETURNING id`,
    [t.tenantId, weekId, t.coachId, t.adminId],
  )).rows[0].id as string;
  const day = (await c.query(`INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, 1, 1) RETURNING id`, [t.tenantId, ver])).rows[0].id as string;
  const block = (await c.query(`INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id`, [t.tenantId, day])).rows[0].id as string;
  const item = (await c.query(
    `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, origin, note) VALUES ($1, $2, 0, $3, 3, 8, 'none', 'coach', $4) RETURNING id`,
    [t.tenantId, block, t.ids.exerciseId, note],
  )).rows[0].id as string;
  await c.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [ver]);
  if (final === 'archived') await c.query(`UPDATE week_versions SET state = 'archived' WHERE id = $1`, [ver]);
  const pdfId = randomUUID();
  const key = pdfKey(t.tenantId, pdfId);
  await c.query(
    `INSERT INTO pdf_artifacts (id, tenant_id, kind, week_version_id, status, storage_key, file_name, bytes, pages, generated_at)
     VALUES ($1, $2, 'week', $3, 'ready', $4, 'Semana.pdf', 100, 6, now())`,
    [pdfId, t.tenantId, ver, key],
  );
  await w.store.put(key, Buffer.from('%PDF-1.4 exemplo'), { contentType: 'application/pdf' });
  return { weekId, versionId: ver, itemId: item, pdfId, key };
}

/**
 * Aluno completo (critérios 2 e 7): conta com sentinelas, vínculo, autorizações, perfil, equipamento, marca, lesão, duas semanas (publicada e
 * arquivada) com PDF no armazenamento, sessão, série, alerta de dor, turma e resultado de WOD, refeição com foto e análise, medida, foto de álbum,
 * pedidos de IA, convite com o e-mail dele, reinício de senha e chave de idempotência com o e-mail na resposta guardada.
 */
export async function fullSubject(w: PrivacyWorld, t: TeamSeed = w.A, o: { name?: string; email?: string } = {}): Promise<Subject> {
  const c = w.admin;
  const p = await person(w, { t, name: o.name ?? SENTINELS.name, email: o.email ?? SENTINELS.email, consents: ['health', 'health_diary', 'meal_ai', 'album', 'album_coach'] });
  const id = p.id;
  await c.query(`INSERT INTO athlete_profiles (tenant_id, athlete_id, goal, level, days_per_week, minutes_per_session, updated_by) VALUES ($1, $2, 'general', 'beginner', 3, 60, $3)`, [t.tenantId, id, t.coachId]);
  await c.query(`INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code) VALUES ($1, $2, 'dumbbell')`, [t.tenantId, id]);
  await c.query(`INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, 100, '2026-01-05', 'tested')`, [t.tenantId, id, t.ids.exerciseId]);
  const injuryId = randomUUID();
  await c.query(`INSERT INTO injuries (id, tenant_id, athlete_id, region, status, started_on, recorded_by, note_enc) VALUES ($1, $2, $3, 'knee', 'active', '2026-01-05', $4, $5)`, [
    injuryId, t.tenantId, id, t.coachId, sealHealth('injuries', t.tenantId, injuryId, SENTINELS.injury),
  ]);
  await c.query(`INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, period) VALUES ($1, 'week', $2, $3, 'queued', 150000, '2000-01')`, [t.tenantId, t.coachId, id]);
  const w1 = await week(w, t, id, '2027-05-03', 'published', SENTINELS.note);
  const w2 = await week(w, t, id, '2027-05-10', 'archived', SENTINELS.note);
  const sid = randomUUID();
  const sessionId = (await c.query(
    `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at, finished_at, effort_rpe, note_enc)
     VALUES ($1, $2, $3, $4, 1, $5, '2027-05-03T10:00:00Z', '2027-05-03T11:00:00Z', 7, $6) RETURNING id`,
    [sid, t.tenantId, id, w1.versionId, randomUUID(), sealHealth('workout_sessions', t.tenantId, sid, SENTINELS.note)],
  )).rows[0].id as string;
  await c.query(
    `INSERT INTO workout_sets (id, tenant_id, athlete_id, session_id, week_item_id, exercise_id, set_no, load_kg, reps, rpe, done, performed_at)
     VALUES ($1, $2, $3, $4, $5, $6, 1, 60, 8, 7, true, '2027-05-03T10:20:00Z')`,
    [randomUUID(), t.tenantId, id, sessionId, w1.itemId, t.ids.exerciseId],
  );
  const painId = randomUUID();
  await c.query(`INSERT INTO pain_alerts (id, tenant_id, athlete_id, session_id, exercise_id, note_enc) VALUES ($1, $2, $3, $4, $5, $6)`, [
    painId, t.tenantId, id, sessionId, t.ids.exerciseId, sealHealth('pain_alerts', t.tenantId, painId, SENTINELS.pain),
  ]);
  await c.query('INSERT INTO cohort_members (tenant_id, cohort_id, athlete_id) VALUES ($1, $2, $3)', [t.tenantId, t.ids.cohortId, id]);
  await c.query(`INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, performed_at) VALUES ($1, $2, $3, 'rx', 'time', 540000, now())`, [t.tenantId, t.ids.wodId, id]);
  const mealPhotoId = await uploadMeal(w, p.token);
  const albumPhotoId = await albumPhoto(w, p);
  const newMealId = randomUUID();
  const mealId = (await c.query(
    `INSERT INTO meals (id, tenant_id, athlete_id, eaten_at, kind, description_enc, kcal, protein_g, carbs_g, fat_g, photo_id)
     VALUES ($1, $2, $3, '2027-05-03T12:00:00Z', 'lunch', $4, 600, 30, 70, 20, $5) RETURNING id`,
    [newMealId, t.tenantId, id, sealHealth('meals', t.tenantId, newMealId, SENTINELS.meal), mealPhotoId],
  )).rows[0].id as string;
  const aiMealId = (await c.query(
    `INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, cost_micro, period, finished_at) VALUES ($1, 'meal', $2, $2, 'succeeded', 30000, 0, '2000-01', now()) RETURNING id`,
    [t.tenantId, id],
  )).rows[0].id as string;
  const newAnalysisId = randomUUID();
  const analysisId = (await c.query(
    `INSERT INTO meal_analyses (id, tenant_id, meal_id, photo_id, ai_request_id, status, foods_enc, kcal_est, protein_est, carbs_est, fat_est, margin_pct, disclaimer_code)
     VALUES ($1, $2, $3, $4, $5, 'confirmed', $6, 300, 10, 50, 5, 25, 'ESTIMATE_CHECK_BEFORE_SAVE') RETURNING id`,
    [newAnalysisId, t.tenantId, mealId, mealPhotoId, aiMealId,
      sealHealth('meal_analyses', t.tenantId, newAnalysisId, JSON.stringify([{ name: SENTINELS.meal, portion: '1 prato', kcal: 300 }]))],
  )).rows[0].id as string;
  await c.query(`INSERT INTO body_measurements (tenant_id, athlete_id, measured_on, weight_kg, waist_cm) VALUES ($1, $2, '2027-05-03', 75.5, 80)`, [t.tenantId, id]);
  await c.query(
    `INSERT INTO invites (tenant_id, email, is_athlete, token_hash, expires_at, created_by) VALUES ($1, $2, true, $3, now() + interval '72 hours', $4)`,
    [t.tenantId, p.email, newToken(t.tenantId).hash, t.adminId],
  );
  await c.query(`INSERT INTO password_resets (tenant_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')`, [t.tenantId, id, newToken(t.tenantId).hash]);
  await c.query(
    `INSERT INTO idempotency_keys (tenant_id, user_id, key, request_hash, state, response_body, expires_at) VALUES ($1, $2, $3, $4, 'done', $5, now() + interval '24 hours')`,
    [t.tenantId, id, randomUUID(), newToken(t.tenantId).hash, JSON.stringify({ email: p.email, name: SENTINELS.name })],
  );
  return {
    ...p,
    ids: { mealPhotoId, albumPhotoId, mealId, analysisId, aiMealId, weekIds: [w1.weekId, w2.weekId], versionIds: [w1.versionId, w2.versionId], pdfIds: [w1.pdfId, w2.pdfId], pdfKeys: [w1.key, w2.key] },
  };
}

/** Bytes da foto como o aluno a recebe (rotas 89 e 90): o arquivo reprocessado, decifrado. */
export async function photoBytes(w: PrivacyWorld, token: string, photoId: string): Promise<Buffer> {
  const l = await link(w, token, photoId);
  if (l.status !== 200) throw new Error(`link da foto respondeu ${l.status}`);
  return (await openUrl(w, l.body.url)).bytes;
}

export const requestExport = (w: PrivacyWorld, token: string) => api<any>(w.app, 'POST', '/v1/me/exports', { token, headers: { 'idempotency-key': randomUUID() } });
export const listExports = (w: PrivacyWorld, token: string) => api<any>(w.app, 'GET', '/v1/me/exports', { token });
export const exportLink = (w: PrivacyWorld, token: string, exportId: string, password: string = TEST_PASSWORD) =>
  api<any>(w.app, 'POST', `/v1/me/exports/${exportId}/link`, { token, body: { password } });
export const requestDeletion = (w: PrivacyWorld, token: string, password: string = TEST_PASSWORD) =>
  api<any>(w.app, 'POST', '/v1/me/deletion', { token, body: { password }, headers: { 'idempotency-key': randomUUID() } });
export const patchMe = (w: PrivacyWorld, token: string, body: unknown) => api<any>(w.app, 'PATCH', '/v1/me', { token, body });

/** Pede, roda o trabalho, pede o link e baixa: devolve o id, o ZIP e os arquivos abertos (caminho → bytes). */
export async function exportNow(w: PrivacyWorld, token: string): Promise<{ exportId: string; files: Record<string, Uint8Array>; zip: Buffer }> {
  const r = await requestExport(w, token);
  if (r.status !== 202) throw new Error(`rota 97 respondeu ${r.status}: ${r.text.slice(0, 200)}`);
  await w.boss.drain('privacy.export');
  const l = await exportLink(w, token, r.body.exportId);
  if (l.status !== 200) throw new Error(`rota 99 respondeu ${l.status}: ${l.text.slice(0, 200)}`);
  const d = await openUrl(w, l.body.url);
  if (d.status !== 200) throw new Error(`rota 100 respondeu ${d.status}`);
  return { exportId: r.body.exportId, files: unzipSync(new Uint8Array(d.bytes)), zip: d.bytes };
}

/** Roda uma função com a equipe no contexto (como o trabalho faz). Só em teste (BR-7). */
export const asTenant = <T>(w: PrivacyWorld, tenantId: string, fn: () => Promise<T>): Promise<T> => w.app.get(Db).asTenant(tenantId, fn);

/** Zera o limite de senha (contador em memória) entre casos. */
/** Zera os contadores de senha (gravados em login_throttle) entre os testes. */
export const freePasswords = async (w: PrivacyWorld): Promise<void> => { await w.admin.query('DELETE FROM login_throttle'); };

export const text = (b: Uint8Array | undefined): string => Buffer.from(b ?? new Uint8Array()).toString('utf8');
export const json = (b: Uint8Array | undefined): any => JSON.parse(text(b));
