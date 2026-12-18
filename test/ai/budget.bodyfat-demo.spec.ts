// Cobertura (auditoria final, onda 3): o tipo `bodyfat_demo` usa a estimativa da refeição, reserva, acerta e recebe 402 no limite.
// Em produção nenhum caminho reserva `bodyfat_demo`: AiRequestService.begin aceita só `week` e `meal`, e a rota 96 responde sempre
// FEATURE_DISABLED (L-139). Este teste exercita as peças que já aceitam o tipo: estimateFor, reserve, a linha em ai_requests e settle.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiRequestsRepository } from '../../src/modules/ai/infra/ai-requests.repository.js';
import { periodOf } from '../../src/modules/ai/domain/period.js';
import { AppError } from '../../src/platform/errors/index.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { buildTestAi, type TestAi } from './ai-harness.js';

const EST_MEAL = 50000n;
let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let ai: TestAi;
let requests: AiRequestsRepository;
const period = () => periodOf(new Date(), 'America/Sao_Paulo');
const inTx = <T>(fn: () => Promise<T>) => ai.db.asTenant(A.tenantId, () => ai.db.transaction(fn));
const budget = async () => {
  const r = (await admin.query('SELECT reserved_micro, spent_micro FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period()])).rows[0];
  return { reserved: BigInt(r.reserved_micro), spent: BigInt(r.spent_micro) };
};

beforeAll(async () => {
  td = await createTestDatabase('aibodyfat');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  ai = await buildTestAi(td.appUrl, td.opsUrl, { AI_EST_MEAL_MICRO: String(EST_MEAL), AI_EST_WEEK_MICRO: '150000' });
  requests = ai.app.get(AiRequestsRepository);
});
afterAll(async () => {
  await ai?.close();
  await admin?.end();
  await td?.drop();
});
beforeEach(async () => {
  await admin.query('DELETE FROM ai_requests WHERE period = $1', [period()]);
  await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period()]);
  await admin.query('UPDATE teams SET ai_limit_micro = $2 WHERE id = $1', [A.tenantId, String(2n * EST_MEAL)]);
});

describe('orçamento do tipo bodyfat_demo', () => {
  it('a estimativa é a da refeição', () => {
    expect(ai.budget.estimateFor('bodyfat_demo')).toBe(EST_MEAL);
  });

  it('reserva até o limite; a terceira recebe 402 AI_BUDGET_EXCEEDED e não reserva nada', async () => {
    const est = ai.budget.estimateFor('bodyfat_demo');
    await inTx(() => ai.budget.reserve(A.tenantId, period(), est));
    await inTx(() => ai.budget.reserve(A.tenantId, period(), est));
    expect(await budget()).toEqual({ reserved: 2n * EST_MEAL, spent: 0n });
    const third = inTx(() => ai.budget.reserve(A.tenantId, period(), est));
    await expect(third).rejects.toBeInstanceOf(AppError);
    await expect(inTx(() => ai.budget.reserve(A.tenantId, period(), est))).rejects.toMatchObject({ code: 'AI_BUDGET_EXCEEDED', status: 402 });
    expect(await budget()).toEqual({ reserved: 2n * EST_MEAL, spent: 0n });
  });

  it('o acerto devolve a reserva, soma o custo real e grava ai.call com kind bodyfat_demo', async () => {
    const est = ai.budget.estimateFor('bodyfat_demo');
    const id = await inTx(async () => {
      await ai.budget.reserve(A.tenantId, period(), est);
      return requests.insert({ tenantId: A.tenantId, kind: 'bodyfat_demo', requestedBy: A.athleteId, athleteId: A.athleteId, period: period(), reservedMicro: est });
    });
    const usage = { provider: 'fake', model: 'fake-bodyfat-v1', tokensIn: 10, tokensOut: 20, costMicro: 30000n, costEstimated: false, latencyMs: 5, attempts: 1 };
    expect(await ai.db.asTenant(A.tenantId, () => ai.service.settle(id, { ok: true, usage }))).toBe(true);
    expect(await budget()).toEqual({ reserved: 0n, spent: 30000n });
    const audit = (await admin.query(`SELECT meta FROM audit_log WHERE action = 'ai.call' AND object_id = $1`, [id])).rows;
    expect(audit.map((r) => r.meta)).toEqual([{ kind: 'bodyfat_demo', status: 'succeeded', costMicro: 30000, model: 'fake-bodyfat-v1' }]);
  });
});
