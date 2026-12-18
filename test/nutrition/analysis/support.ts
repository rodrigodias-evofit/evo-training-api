/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Mundo dos testes da HIST-ET-024: duas equipes do seed, a API inteira com o FakeAiGateway (AI_PROVIDER=fake), armazenamento em disco e
// relógio ajustável. Nenhum teste chama a IA de verdade nem lê chave de fornecedor. Toda imagem vem de test/support/fake-image.ts.
import { randomUUID } from 'node:crypto';
import { openHealth } from '../../support/health-text.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AI_GATEWAY, type FakeAiGateway } from '../../../src/modules/ai/index.js';
import { Clock } from '../../../src/platform/clock/index.js';
import { newToken } from '../../../src/platform/crypto/token.js';
import { LOG_STREAM } from '../../../src/platform/logging/index.js';
import { BossService } from '../../../src/platform/queue/index.js';
import { OBJECT_STORE } from '../../../src/platform/storage/index.js';
import { api, createTestApp } from '../../support/app.js';
import { connect, createTestDatabase } from '../../support/db.js';
import { gradientJpeg } from '../../support/fake-image.js';
import { grantConsent, seedFull, type TeamSeed } from '../../support/seed-full.js';
import { freeUploads, mealOp, syncBatch, TestClock, upload, type MediaWorld } from '../../media/support.js';

export interface AnalysisWorld extends MediaWorld {
  fake: FakeAiGateway;
  /** Linhas de registro da aplicação (só com `captureLogs`). */
  logs: string[];
}

export async function buildAnalysisWorld(label: string, opts: { captureLogs?: boolean } = {}): Promise<AnalysisWorld> {
  const storageDir = await mkdtemp(join(tmpdir(), 'evo-analysis-'));
  process.env.STORAGE_DIR = storageDir;
  const td = await createTestDatabase(label);
  const admin = await connect(td.adminUrl);
  const { teamA: A, teamB: B } = await seedFull(td.adminUrl);
  const clock = new TestClock();
  const logs: string[] = [];
  const capture = { write: (chunk: string) => void logs.push(...String(chunk).split('\n').filter((l) => l.trim() !== '')) };
  const app = await createTestApp({
    appUrl: td.appUrl, opsUrl: td.opsUrl, logLevel: opts.captureLogs ? 'info' : 'fatal',
    overrides: [[Clock, clock], ...(opts.captureLogs ? [[LOG_STREAM, capture] as [unknown, unknown]] : [])],
  });
  return {
    td, admin, app, A, B, clock, storageDir, store: app.get(OBJECT_STORE), boss: app.get(BossService), fake: app.get(AI_GATEWAY) as FakeAiGateway, logs,
    close: async () => { await app.close(); await admin.end(); await td.drop(); await rm(storageDir, { recursive: true, force: true }); },
  };
}

/** Liga ou desliga a chave geral por SQL (o operador usa `flag:set`; aqui o papel evo_migrator). */
export const setFlag = (w: AnalysisWorld, on: boolean) => w.admin.query(`UPDATE feature_flags SET enabled = $1 WHERE key = 'real_photo_ai'`, [on]);

export interface Student { id: string; token: string; name: string; email: string; t: TeamSeed }
/** Aluno novo, vinculado ao treinador da equipe, com sessão própria e as autorizações pedidas (padrão: (f) e (b)), no texto vigente. */
export async function student(w: AnalysisWorld, o: { t?: TeamSeed; name?: string; consents?: string[] } = {}): Promise<Student> {
  const t = o.t ?? w.A;
  const id = randomUUID();
  const name = o.name ?? 'Aluno Exemplo Novo';
  const email = `${id}@exemplo.test`;
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, $4, 'x', true, '1990-05-17')`, [id, t.tenantId, email, name]);
  await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, id, t.coachId, t.adminId]);
  const { token, hash } = newToken(t.tenantId);
  await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [t.tenantId, id, hash]);
  await w.admin.query(`INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, 'terms', 1), ($1, $2, 'privacy', 1)`, [t.tenantId, id]);
  for (const k of o.consents ?? ['health_diary', 'meal_ai']) {
    const v = (await w.admin.query('SELECT max(version)::int AS v FROM consent_texts WHERE kind = $1', [k])).rows[0].v as number; // texto vigente
    await grantConsent(w.admin, t.tenantId, id, k, 'granted', v);
  }
  return { id, token, name, email, t };
}

/** Sobe uma foto fictícia pela rota 88 e grava uma refeição com ela pela sincronização (rota 64). */
export async function mealWithPhoto(w: AnalysisWorld, s: Student, o: { description?: string; data?: Record<string, unknown> } = {}): Promise<{ mealId: string; photoId: string }> {
  freeUploads(w);
  const up = await upload(w, s.token, await gradientJpeg());
  if (up.status !== 201) throw new Error(`upload respondeu ${up.status}`);
  const mealId = randomUUID();
  const r = await syncBatch(w, [mealOp(mealId, { photoId: up.body.id, ...(o.description ? { description: o.description } : {}), ...(o.data ?? {}) })], s.token);
  if (r.body?.results?.[0]?.result !== 'applied') throw new Error(`refeição não gravada: ${JSON.stringify(r.body?.results?.[0])}`);
  return { mealId, photoId: up.body.id as string };
}

export const analyze = (w: AnalysisWorld, token: string, mealId: string, key: string = randomUUID()) =>
  api<any>(w.app, 'POST', `/v1/athletes/me/meals/${mealId}/analysis`, { token, headers: { 'idempotency-key': key } });
export const confirm = (w: AnalysisWorld, token: string, mealId: string, body: unknown) =>
  api<any>(w.app, 'POST', `/v1/athletes/me/meals/${mealId}/analysis/confirm`, { token, body });
/** Rota 84 filtrada por uma refeição. `athleteId` = `me` para o aluno. */
export const readMeal = async (w: AnalysisWorld, token: string, mealId: string, athleteId = 'me') =>
  api<any>(w.app, 'GET', `/v1/athletes/${athleteId}/meals?mealId=${mealId}`, { token });
export const drainMeal = (w: AnalysisWorld) => w.boss.drain('ai.meal');

/** `foods` vem aberto: a lista de alimentos fica cifrada no banco (migração 031). */
export const analysisRows = async (w: AnalysisWorld, mealId: string) =>
  (await w.admin.query(
    `SELECT id, tenant_id, status, failure_code, kcal_est, margin_pct, disclaimer_code, foods_enc, ai_request_id, protein_est::text AS protein_est
     FROM meal_analyses WHERE meal_id = $1 ORDER BY created_at, id`, [mealId],
  )).rows.map(({ tenant_id, foods_enc, ...r }) => {
    const json = openHealth('meal_analyses', tenant_id, r.id, foods_enc);
    return { ...r, foods: json === null ? null : JSON.parse(json) };
  });
export const aiRequest = async (w: AnalysisWorld, id: string) =>
  (await w.admin.query('SELECT status, failure_code, cost_micro::text AS cost, kind FROM ai_requests WHERE id = $1', [id])).rows[0];
/** Soma do orçamento da equipe fora do período 2000-01 (que é do seed). */
export const budget = async (w: AnalysisWorld, t: TeamSeed = w.A) =>
  (await w.admin.query(
    "SELECT COALESCE(sum(reserved_micro), 0)::text AS reserved, COALESCE(sum(spent_micro), 0)::text AS spent FROM ai_budget_periods WHERE tenant_id = $1 AND period <> '2000-01'",
    [t.tenantId],
  )).rows[0] as { reserved: string; spent: string };
export const mealJobs = async (w: AnalysisWorld, objectId?: string) =>
  Number((await w.admin.query("SELECT count(*) AS n FROM pgboss.job WHERE name = 'ai.meal' AND ($1::text IS NULL OR data->>'objectId' = $1)", [objectId ?? null])).rows[0].n);
export const code = (r: { status: number; body: any }) => [r.status, r.body?.error?.code];
export const consentErr = (r: { status: number; body: any }) => [r.status, r.body?.error?.code, r.body?.error?.details?.[0]?.kinds];
