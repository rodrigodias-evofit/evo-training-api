/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 15: rotas 24 (uso da equipe) e 61 (pedido do autor).
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { periodOf } from '../../src/modules/ai/domain/period.js';
import { api } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { buildTestAi, type TestAi } from './ai-harness.js';

let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let B: TeamSeed;
let ai: TestAi;
const period = periodOf(new Date(), 'America/Sao_Paulo');
const usage = (token: string, q = '') => api<any>(ai.app, 'GET', `/v1/team/ai-usage${q}`, { token });
const setBudget = async (t: TeamSeed, limit: number, spent: number, reserved: number, p = period) => {
  await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [t.tenantId, p]);
  await admin.query('INSERT INTO ai_budget_periods (tenant_id, period, limit_micro, reserved_micro, spent_micro) VALUES ($1, $2, $3, $4, $5)', [t.tenantId, p, limit, reserved, spent]);
};
const insertReq = async (t: TeamSeed, kind: string, status: string, cost: number | null, p = period, by = t.coachId): Promise<string> =>
  (await admin.query(
    `INSERT INTO ai_requests (tenant_id, kind, requested_by, status, reserved_micro, period, cost_micro, failure_code) VALUES ($1, $2, $3, $4, 1000, $5, $6, $7) RETURNING id`,
    [t.tenantId, kind, by, status, p, cost, status === 'failed' ? 'AI_TIMEOUT' : null],
  )).rows[0].id;

beforeAll(async () => {
  td = await createTestDatabase('airoutes');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  ai = await buildTestAi(td.appUrl, td.opsUrl);
});
afterAll(async () => {
  await ai?.close();
  await admin?.end();
  await td?.drop();
});

describe('rota 24: GET /v1/team/ai-usage', () => {
  it('sem linha de período: limite da equipe, gasto e reserva zero, warn80 falso', async () => {
    await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period]);
    await admin.query('DELETE FROM ai_requests WHERE tenant_id = $1 AND period = $2', [A.tenantId, period]);
    const r = await usage(A.tokens.admin);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ month: period, limitMicro: 20000000, spentMicro: 0, reservedMicro: 0, warn80: false, byKind: [] });
  });
  it('devolve os números certos e agrega por tipo (valores bigint viram number)', async () => {
    await setBudget(A, 20_000_000, 1_500_000, 300_000);
    await admin.query('DELETE FROM ai_requests WHERE tenant_id = $1', [A.tenantId]);
    await insertReq(A, 'week', 'succeeded', 90000);
    await insertReq(A, 'week', 'succeeded', 110000);
    await insertReq(A, 'week', 'failed', 0);
    await insertReq(A, 'week', 'queued', null);
    await insertReq(A, 'meal', 'succeeded', 20000);
    await insertReq(A, 'week', 'succeeded', 999999, '2020-01'); // outro mês não entra
    const r = await usage(A.tokens.admin);
    expect(r.body).toEqual({
      month: period, limitMicro: 20_000_000, spentMicro: 1_500_000, reservedMicro: 300_000, warn80: false,
      byKind: [
        { kind: 'meal', calls: 1, succeeded: 1, failed: 0, costMicro: 20000 },
        { kind: 'week', calls: 4, succeeded: 2, failed: 1, costMicro: 200000 },
      ],
    });
    expect(typeof r.body.limitMicro).toBe('number');
  });
  it('warn80 vira true em 80% (spent + reserved) e é falso em 79%', async () => {
    await setBudget(A, 1_000_000, 700_000, 90_000);
    expect((await usage(A.tokens.admin)).body.warn80).toBe(false); // 79%
    await setBudget(A, 1_000_000, 700_000, 100_000);
    expect((await usage(A.tokens.admin)).body.warn80).toBe(true); // 80% exato
    await setBudget(A, 1_000_000, 0, 800_001);
    expect((await usage(A.tokens.admin)).body.warn80).toBe(true);
    await setBudget(A, 0, 0, 0);
    expect((await usage(A.tokens.admin)).body.warn80).toBe(false); // limite zero nunca avisa
  });
  it('month informado e formato inválido', async () => {
    await setBudget(A, 5_000_000, 1, 2, '2026-01');
    const r = await usage(A.tokens.admin, '?month=2026-01');
    expect(r.body).toMatchObject({ month: '2026-01', limitMicro: 5_000_000, spentMicro: 1, reservedMicro: 2 });
    for (const bad of ['2026-13', '2026-1', 'abc', '2026-00', '20260101', '2026-01%00']) {
      const x = await usage(A.tokens.admin, `?month=${bad}`);
      expect([bad, x.status, x.body.error.code]).toEqual([bad, 400, 'VALIDATION_FAILED']);
    }
  });
  it('treinador e aluno recebem 403; sem token, 401; administrador-treinador passa', async () => {
    expect((await usage(A.tokens.coach)).status).toBe(403);
    expect((await usage(A.tokens.athlete)).status).toBe(403);
    expect((await api<any>(ai.app, 'GET', '/v1/team/ai-usage')).status).toBe(401);
    expect((await usage(A.ids.adminCoachToken!)).status).toBe(200);
  });
  it('a equipe B nunca vê a A', async () => {
    await setBudget(A, 9_000_000, 8_000_000, 0);
    await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1', [B.tenantId]);
    await admin.query('DELETE FROM ai_requests WHERE tenant_id = $1', [B.tenantId]);
    const r = await usage(B.tokens.admin);
    expect(r.body).toEqual({ month: period, limitMicro: 20000000, spentMicro: 0, reservedMicro: 0, warn80: false, byKind: [] });
  });
});

describe('rota 61: GET /v1/ai-requests/:requestId', () => {
  const get = (token: string, id: string) => api<any>(ai.app, 'GET', `/v1/ai-requests/${id}`, { token });
  it('o autor vê o próprio pedido, sem versionId quando não há registro de assunto', async () => {
    const id = await insertReq(A, 'week', 'failed', 0);
    const r = await get(A.tokens.coach, id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id, kind: 'week', status: 'failed', failureCode: 'AI_TIMEOUT', versionId: null, finishedAt: null });
    expect(new Date(r.body.createdAt).toISOString()).toBe(r.body.createdAt);
    expect(Object.keys(r.body).sort()).toEqual(['createdAt', 'failureCode', 'finishedAt', 'id', 'kind', 'status', 'versionId']);
  });
  it('versionId vem do registro de assunto do tipo da linha', async () => {
    const id = await insertReq(A, 'week', 'succeeded', 1);
    const meal = await insertReq(A, 'meal', 'succeeded', 1);
    const version = randomUUID();
    const seen: string[] = [];
    ai.registry.register('week', async (aiId) => { seen.push(aiId); return version; });
    expect((await get(A.tokens.coach, id)).body.versionId).toBe(version);
    expect(seen).toEqual([id]);
    expect((await get(A.tokens.coach, meal)).body.versionId).toBeNull(); // sem registro para meal
  });
  it('outro treinador da mesma equipe e a equipe B recebem 404; administrador e aluno recebem 403; id ruim 400', async () => {
    const id = await insertReq(A, 'week', 'queued', null);
    for (const t of [A.ids.otherCoachToken!, B.tokens.coach]) {
      const r = await get(t, id);
      expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
    }
    expect((await get(A.tokens.admin, id)).status).toBe(403);
    expect((await get(A.tokens.athlete, id)).status).toBe(403);
    expect((await get(A.tokens.coach, randomUUID())).status).toBe(404);
    expect((await get(A.tokens.coach, 'nao-e-uuid')).status).toBe(400);
    expect((await api<any>(ai.app, 'GET', `/v1/ai-requests/${id}`)).status).toBe(401);
  });
  it('o administrador-treinador autor do pedido o vê, e o corpo de 404 é o mesmo para inexistente e alheio', async () => {
    const mine = await insertReq(A, 'week', 'succeeded', 1, period, A.ids.adminCoachId!);
    expect((await get(A.ids.adminCoachToken!, mine)).status).toBe(200);
    const alien = await get(A.ids.otherCoachToken!, mine);
    const none = await get(A.ids.otherCoachToken!, randomUUID());
    expect({ ...alien.body.error, requestId: '' }).toEqual({ ...none.body.error, requestId: '' });
  });
});
