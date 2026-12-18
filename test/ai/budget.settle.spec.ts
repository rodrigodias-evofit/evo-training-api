// Critério 4: o acerto devolve a reserva, soma só o custo real e é idempotente. Pedido aberto demais é fechado sem reserva presa.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sumUsage } from '../../src/modules/ai/app/cost.js';
import { periodOf } from '../../src/modules/ai/domain/period.js';
import type { Usage } from '../../src/modules/ai/infra/ai-gateway.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { buildTestAi, type TestAi } from './ai-harness.js';

const EST = 150000n;
let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let ai: TestAi;
const period = () => periodOf(new Date(), 'America/Sao_Paulo');
const bigs = <T extends Record<string, unknown>>(r: T): T => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, /_micro$/.test(k) && v !== null ? BigInt(v as string) : v])) as T; // o pg devolve bigint como texto
const usage = (over: Partial<Usage> = {}): Usage => ({ provider: 'fake', model: 'fake-week-v1', tokensIn: 1000, tokensOut: 2000, costMicro: 90000n, costEstimated: false, latencyMs: 12, attempts: 1, ...over });
const begin = () => ai.db.asTenant(A.tenantId, () => ai.service.begin({ kind: 'week', requestedBy: A.coachId, athleteId: A.athleteId }));
const settle = (id: string, r: Parameters<typeof ai.service.settle>[1]) => ai.db.asTenant(A.tenantId, () => ai.service.settle(id, r));
const budget = async () => bigs((await admin.query('SELECT reserved_micro, spent_micro FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period()])).rows[0] as { reserved_micro: bigint; spent_micro: bigint });
const row = async (id: string) => bigs((await admin.query('SELECT * FROM ai_requests WHERE id = $1', [id])).rows[0]);
const auditOf = async (id: string) => (await admin.query(`SELECT actor_kind, meta, tenant_id FROM audit_log WHERE action = 'ai.call' AND object_id = $1`, [id])).rows;

beforeAll(async () => {
  td = await createTestDatabase('aisettle');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  ai = await buildTestAi(td.appUrl, td.opsUrl, { AI_EST_WEEK_MICRO: String(EST), AI_LIMIT_WEEK_PER_HOUR: '1000' });
});
afterAll(async () => {
  await ai?.close();
  await admin?.end();
  await td?.drop();
});
beforeEach(async () => {
  await admin.query('DELETE FROM ai_requests WHERE period = $1', [period()]);
  await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period()]);
  await admin.query('UPDATE teams SET ai_limit_micro = 100000000 WHERE id = $1', [A.tenantId]);
});

describe('acerto', () => {
  it('sucesso com custo 90000 sobre reserva de 150000: reserved 0 e spent 90000', async () => {
    const { aiRequestId } = await begin();
    expect(await budget()).toMatchObject({ reserved_micro: EST, spent_micro: 0n });
    await ai.service.markRunning(aiRequestId).catch(() => undefined);
    await settle(aiRequestId, { ok: true, usage: usage() });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 90000n });
    expect(await row(aiRequestId)).toMatchObject({ status: 'succeeded', failure_code: null, cost_micro: 90000n, cost_estimated: false, tokens_in: 1000, tokens_out: 2000, model: 'fake-week-v1', provider: 'fake', attempts: 1, latency_ms: 12 });
    expect((await row(aiRequestId)).finished_at).not.toBeNull();
  });
  it('markRunning muda queued para running, e só uma vez', async () => {
    const { aiRequestId } = await begin();
    await ai.db.asTenant(A.tenantId, () => ai.service.markRunning(aiRequestId));
    expect((await row(aiRequestId)).status).toBe('running');
    await settle(aiRequestId, { ok: false, failureCode: 'AI_TIMEOUT' });
    await ai.db.asTenant(A.tenantId, () => ai.service.markRunning(aiRequestId));
    expect((await row(aiRequestId)).status).toBe('failed'); // pedido fechado não reabre
  });
  it('falha sem resposta (conexão recusada) devolve a reserva e deixa spent igual', async () => {
    const { aiRequestId } = await begin();
    await settle(aiRequestId, { ok: false, failureCode: 'AI_PROVIDER_ERROR', usage: usage({ costMicro: 0n, tokensIn: null, tokensOut: null }) });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 0n });
    expect(await row(aiRequestId)).toMatchObject({ status: 'failed', failure_code: 'AI_PROVIDER_ERROR', cost_micro: 0n });
  });
  it('tempo esgotado cobra a reserva: o fornecedor pode ter cobrado a chamada abandonada', async () => {
    const { aiRequestId } = await begin();
    await settle(aiRequestId, { ok: false, failureCode: 'AI_TIMEOUT', usage: usage({ costMicro: null, costEstimated: true, tokensIn: null, tokensOut: null }) });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: EST });
    expect(await row(aiRequestId)).toMatchObject({ status: 'failed', failure_code: 'AI_TIMEOUT', cost_micro: EST, cost_estimated: true });
  });
  it('falha sem uso nenhum (pedido que nem chegou ao gateway) também só devolve a reserva', async () => {
    const { aiRequestId } = await begin();
    await settle(aiRequestId, { ok: false, failureCode: 'AI_BAD_REQUEST' });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 0n });
    expect(await row(aiRequestId)).toMatchObject({ attempts: 0, cost_micro: 0n });
  });
  it('resposta inválida que chegou custa o que o fornecedor cobrou', async () => {
    const { aiRequestId } = await begin();
    await settle(aiRequestId, { ok: false, failureCode: 'AI_INVALID_OUTPUT', usage: usage({ costMicro: 120000n, attempts: 2 }) });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 120000n });
  });
  it('custo desconhecido com resposta recebida cobra a reserva e marca estimado', async () => {
    const { aiRequestId } = await begin();
    await settle(aiRequestId, { ok: true, usage: usage({ costMicro: null, costEstimated: true }) });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: EST });
    expect(await row(aiRequestId)).toMatchObject({ cost_micro: EST, cost_estimated: true });
  });
  it('duas tentativas de custo desconhecido cobram duas reservas; a informada soma o valor dela', async () => {
    const two = await begin();
    const unknown = usage({ costMicro: null, costEstimated: true, tokensIn: null, tokensOut: null });
    await settle(two.aiRequestId, { ok: false, failureCode: 'AI_TIMEOUT', usage: sumUsage([unknown, unknown], { provider: 'fake', model: 'fake-week-v1' }) });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 2n * EST });
    expect(await row(two.aiRequestId)).toMatchObject({ cost_micro: 2n * EST, cost_estimated: true, attempts: 2 });
    const mixed = await begin();
    await settle(mixed.aiRequestId, { ok: true, usage: sumUsage([unknown, usage({ costMicro: 700n })], { provider: 'fake', model: 'fake-week-v1' }) });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 3n * EST + 700n });
    expect(await row(mixed.aiRequestId)).toMatchObject({ cost_micro: EST + 700n, cost_estimated: true });
  });
  it('chamar settle duas vezes, ou cinco ao mesmo tempo, não soma duas vezes', async () => {
    const { aiRequestId } = await begin();
    await Promise.all([1, 2, 3, 4, 5].map(() => settle(aiRequestId, { ok: true, usage: usage() })));
    await settle(aiRequestId, { ok: true, usage: usage() });
    await settle(aiRequestId, { ok: false, failureCode: 'AI_TIMEOUT' });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 90000n });
    expect(await row(aiRequestId)).toMatchObject({ status: 'succeeded', cost_micro: 90000n });
    expect(await auditOf(aiRequestId)).toHaveLength(1); // uma só auditoria
  });
  it('a reserva dos outros pedidos fica intacta no acerto de um', async () => {
    const a = await begin();
    const b = await begin();
    await settle(a.aiRequestId, { ok: true, usage: usage() });
    expect(await budget()).toMatchObject({ reserved_micro: EST, spent_micro: 90000n });
    await settle(b.aiRequestId, { ok: false, failureCode: 'AI_NO_PROVIDER' });
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 90000n });
  });
  it('auditoria ai.call: só tipo, estado, custo e modelo; o código da falha fica fora da meta', async () => {
    const ok = await begin();
    await settle(ok.aiRequestId, { ok: true, usage: usage() });
    const bad = await begin();
    await settle(bad.aiRequestId, { ok: false, failureCode: 'AI_PROVIDER_CREDIT', usage: usage({ costMicro: 0n }) });
    const [a] = await auditOf(ok.aiRequestId);
    const [b] = await auditOf(bad.aiRequestId);
    expect(a.meta).toEqual({ kind: 'week', status: 'succeeded', costMicro: 90000, model: 'fake-week-v1' });
    expect(b.meta).toEqual({ kind: 'week', status: 'failed', costMicro: 0, model: 'fake-week-v1' });
    expect(JSON.stringify(b.meta)).not.toContain('AI_PROVIDER_CREDIT');
    expect(a.tenant_id).toBe(A.tenantId);
  });
});

describe('pedido que não terminou nunca prende a reserva', () => {
  it('releaseStale fecha pedidos antigos como AI_TIMEOUT: na fila sem custo, em andamento com a reserva cobrada; e é idempotente', async () => {
    const q = await begin();
    const r = await begin();
    await ai.db.asTenant(A.tenantId, () => ai.service.markRunning(r.aiRequestId));
    const done = await begin();
    await settle(done.aiRequestId, { ok: true, usage: usage() });
    expect(await budget()).toMatchObject({ reserved_micro: EST * 2n, spent_micro: 90000n });
    await admin.query(`UPDATE ai_requests SET created_at = now() - interval '1 hour' WHERE id IN ($1, $2)`, [q.aiRequestId, r.aiRequestId]);
    const n = await ai.db.asTenant(A.tenantId, () => ai.service.releaseStale(600));
    expect(n).toBe(2);
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 90000n + EST });
    expect(await row(q.aiRequestId)).toMatchObject({ status: 'failed', failure_code: 'AI_TIMEOUT', cost_micro: 0n });
    expect(await row(r.aiRequestId)).toMatchObject({ status: 'failed', failure_code: 'AI_TIMEOUT', cost_micro: EST, cost_estimated: true });
    expect((await row(done.aiRequestId)).status).toBe('succeeded');
    expect(await ai.db.asTenant(A.tenantId, () => ai.service.releaseStale(600))).toBe(0);
    expect(await budget()).toMatchObject({ reserved_micro: 0n, spent_micro: 90000n + EST });
  });
  it('pedido recente não é tocado pela varredura', async () => {
    const q = await begin();
    expect(await ai.db.asTenant(A.tenantId, () => ai.service.releaseStale(600))).toBe(0);
    expect((await row(q.aiRequestId)).status).toBe('queued');
    expect((await budget()).reserved_micro).toBe(EST);
  });
  it('o orçamento volta a ter folga depois da varredura', async () => {
    await admin.query('UPDATE teams SET ai_limit_micro = $1 WHERE id = $2', [EST.toString(), A.tenantId]);
    const q = await begin();
    await expect(begin()).rejects.toMatchObject({ code: 'AI_BUDGET_EXCEEDED' });
    await admin.query(`UPDATE ai_requests SET created_at = now() - interval '2 hours' WHERE id = $1`, [q.aiRequestId]);
    await ai.db.asTenant(A.tenantId, () => ai.service.releaseStale(600));
    await expect(begin()).resolves.toBeTruthy();
  });
});

describe('período no fuso da equipe', () => {
  it('o pedido grava o mês no fuso da equipe', async () => {
    await admin.query(`UPDATE teams SET timezone = 'Pacific/Kiritimati' WHERE id = $1`, [A.tenantId]);
    try {
      const r = await begin();
      expect(r.period).toBe(periodOf(new Date(), 'Pacific/Kiritimati'));
    } finally {
      await admin.query(`UPDATE teams SET timezone = 'America/Sao_Paulo' WHERE id = $1`, [A.tenantId]);
      await admin.query('DELETE FROM ai_requests WHERE period <> $1', [period()]);
      await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period <> $2 AND period <> $3', [A.tenantId, period(), '2000-01']);
    }
  });
});
