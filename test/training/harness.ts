/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// API inteira contra um banco de teste, com as duas equipes do seed (cada uma com semana publicada, sessão, série e alerta de dor de fixture).
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { newToken } from '../../src/platform/crypto/token.js';
import { SyncRateLimiter } from '../../src/platform/sync/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { grantConsent, seedFull, type TeamSeed } from '../support/seed-full.js';

export interface TrainingWorld {
  td: TestDatabase;
  admin: pg.Client;
  app: INestApplication;
  A: TeamSeed;
  B: TeamSeed;
  close(): Promise<void>;
}

export async function buildTrainingWorld(label: string, poolMax = 12): Promise<TrainingWorld> {
  const td = await createTestDatabase(label);
  const admin = await connect(td.adminUrl);
  const { teamA: A, teamB: B } = await seedFull(td.adminUrl);
  const app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, poolMax });
  return { td, admin, app, A, B, close: async () => { await app.close(); await admin.end(); await td.drop(); } };
}

export interface Op { seq: number; entity: string; id: string; rev: number; deleted: boolean; data: unknown }
let seq = 0;
export const resetSeq = (): void => { seq = 0; };
export const op = (entity: string, data: unknown, over: Partial<Op> = {}): Op => ({ seq: seq++, entity, id: randomUUID(), rev: 1, deleted: false, data, ...over });

export const sessionData = (t: TeamSeed, over: Record<string, unknown> = {}) => ({
  weekVersionId: t.ids.weekVersionId, dayIndex: 1, deviceId: randomUUID(), startedAt: '2026-11-02T10:00:00.000Z', finishedAt: null, effortRpe: null, note: null, ...over,
});
export const setData = (t: TeamSeed, sessionId: string, over: Record<string, unknown> = {}) => ({
  sessionId, weekItemId: t.ids.weekItemId, exerciseId: t.ids.exerciseId, setNo: 1, loadKg: 60, reps: 8, rpe: 7, done: true, performedAt: '2026-11-02T10:20:00.000Z', ...over,
});
export const painData = (t: TeamSeed, sessionId: string, over: Record<string, unknown> = {}) => ({ sessionId, exerciseId: t.ids.exerciseId, note: 'Dor no joelho esquerdo', ...over });

export const sync = (w: TrainingWorld, ops: Op[], token: string = w.A.tokens.athlete, body: Record<string, unknown> = {}) =>
  api<any>(w.app, 'POST', '/v1/sync/batch', { token, body: { ops, ...body } });

/** Esvazia a janela do limite de lotes (30 por minuto por usuário): os testes de regra mandam muitos lotes pequenos. */
export const freeLimiter = (w: TrainingWorld): void => { (w.app.get(SyncRateLimiter) as unknown as { hits: Map<string, number[]> }).hits.clear(); };

/** Um lote com uma operação: devolve o resultado dela. */
export async function one(w: TrainingWorld, o: Op, token: string = w.A.tokens.athlete): Promise<any> {
  freeLimiter(w);
  const r = await sync(w, [o], token);
  expectOk(r);
  return r.body.results[0];
}
function expectOk(r: { status: number; text: string }): void {
  if (r.status !== 200) throw new Error(`lote respondeu ${r.status}: ${r.text.slice(0, 300)}`);
}

export const count = async (w: TrainingWorld, sql: string, args: unknown[] = []): Promise<number> => Number((await w.admin.query(sql, args)).rows[0].n);

/** Concede a autorização `health` ao aluno pela rota 39 (o caminho real) com a versão de texto vigente. */
export const decideHealth = (w: TrainingWorld, token: string, decision: 'granted' | 'revoked', opts: { eraseData?: boolean; textVersion?: number } = {}) =>
  api<any>(w.app, 'POST', '/v1/athletes/me/consents', {
    token, body: { kind: 'health', textVersion: opts.textVersion ?? 2, decision, ...(opts.eraseData === undefined ? {} : { eraseData: opts.eraseData }) },
  });

/** Aluno novo da equipe, vinculado ao treinador, com token próprio. A autorização `health` fica a cargo do teste. */
export async function newAthlete(w: TrainingWorld, t: TeamSeed = w.A, opts: { health?: boolean; link?: boolean } = {}): Promise<{ id: string; token: string }> {
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo Novo', 'x', true, '1990-01-01')`, [id, t.tenantId, `${id}@exemplo.test`]);
  if (opts.link !== false) await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, id, t.coachId, t.adminId]);
  if (opts.health) await grantConsent(w.admin, t.tenantId, id, 'health');
  const { token, hash } = newToken(t.tenantId);
  await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [t.tenantId, id, hash]);
  await w.admin.query(`INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, 'terms', 1), ($1, $2, 'privacy', 1)`, [t.tenantId, id]);
  return { id, token };
}

/** Semana publicada de um aluno novo, com um item (a sessão do aluno precisa de uma versão dele). */
export async function publishedWeekFor(w: TrainingWorld, athleteId: string, t: TeamSeed = w.A, startDate = '2027-03-08'): Promise<{ versionId: string; itemId: string; weekId: string }> {
  const weekId = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [t.tenantId, athleteId, t.coachId, startDate])).rows[0].id as string;
  const versionId = (await w.admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $4, now(), now()) RETURNING id`,
    [t.tenantId, weekId, t.coachId, t.adminId],
  )).rows[0].id as string; // nasce rascunho: a árvore de versão publicada é imutável (HIST-ET-015)
  const day = (await w.admin.query(`INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, 1, 1) RETURNING id`, [t.tenantId, versionId])).rows[0].id as string;
  const block = (await w.admin.query(`INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id`, [t.tenantId, day])).rows[0].id as string;
  const itemId = (await w.admin.query(
    `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, origin) VALUES ($1, $2, 0, $3, 3, 8, 'none', 'coach') RETURNING id`,
    [t.tenantId, block, t.ids.exerciseId],
  )).rows[0].id as string;
  await w.admin.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [versionId]);
  return { versionId, itemId, weekId };
}
