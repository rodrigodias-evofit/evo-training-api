/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-013: dinheiro. Pedidos simultâneos, reenvio, trabalho repetido e queda no meio nunca pagam duas vezes nem deixam reserva presa.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiWeekWorker } from '../../src/modules/weeks/app/ai-week.worker.js';
import { SweepRunner, TenantJob } from '../../src/platform/queue/index.js';
import { buildWeeksWorld, count, createWeek, idem, type WeeksWorld } from './harness.js';

let w: WeeksWorld;
let seq = 0;
const nextStart = () => new Date(Date.UTC(2050, 0, 3 + 14 * seq++)).toISOString().slice(0, 10);
const budget = async () => (await w.admin.query("SELECT COALESCE(sum(reserved_micro), 0)::text AS reserved, COALESCE(sum(spent_micro), 0)::text AS spent FROM ai_budget_periods WHERE tenant_id = $1 AND period <> '2000-01'", [w.A.tenantId])).rows[0] as { reserved: string; spent: string };
const aiRows = async () => (await w.admin.query("SELECT id, status, cost_micro::text AS cost FROM ai_requests WHERE tenant_id = $1 AND period <> '2000-01' ORDER BY created_at", [w.A.tenantId])).rows;

beforeAll(async () => {
  w = await buildWeeksWorld('weeksconc', { AI_EST_WEEK_MICRO: '150000' });
  await w.admin.query('DELETE FROM workout_sessions WHERE week_version_id IN (SELECT id FROM week_versions WHERE week_id = $1)', [w.A.ids.weekId]); // as sessões do seed (HIST-ET-018) prendem a versão
  await w.admin.query('DELETE FROM weeks WHERE id = $1', [w.A.ids.weekId]);
});
afterAll(async () => { await w?.close(); });
beforeEach(async () => {
  w.ai.fake.reset();
  await w.boss.drain('ai.week'); // nenhum trabalho de um teste anterior sobra
  await w.admin.query('DELETE FROM workout_sessions WHERE tenant_id = $1', [w.A.tenantId]); // sessões do seed (HIST-ET-018)
  await w.admin.query("DELETE FROM weeks WHERE tenant_id = $1", [w.A.tenantId]);
  await w.admin.query("DELETE FROM ai_requests WHERE tenant_id = $1 AND period <> '2000-01'", [w.A.tenantId]);
  await w.admin.query("DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period <> '2000-01'", [w.A.tenantId]);
});

const body = (startDate: string) => ({ startDate, intent: 'progredir', startedFrom: 'ai', restrictionConfirmed: true });

describe('pedidos simultâneos', () => {
  it('duas criações iguais ao mesmo tempo com chaves diferentes: uma semana, uma reserva, uma recusa WEEK_OVERLAP', async () => {
    const start = nextStart();
    const rs = await Promise.all([createWeek(w, body(start)), createWeek(w, body(start))]);
    expect(rs.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(rs.find((r) => r.status === 409)!.body.error.code).toBe('WEEK_OVERLAP');
    expect(await count(w, 'SELECT count(*) AS n FROM weeks WHERE athlete_id = $1', [w.A.athleteId])).toBe(1);
    expect(await aiRows()).toHaveLength(1);
    expect((await budget()).reserved).toBe('150000');
    await w.boss.drain('ai.week');
    expect(w.ai.fake.calls).toBe(1);
  });

  it('duas criações com datas que se sobrepõem (3 dias de diferença) ao mesmo tempo: só uma passa e só uma reserva existe', async () => {
    const start = nextStart();
    const later = new Date(Date.parse(`${start}T00:00:00Z`) + 3 * 86400000).toISOString().slice(0, 10);
    const rs = await Promise.all([createWeek(w, body(start)), createWeek(w, body(later))]);
    expect(rs.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(await count(w, 'SELECT count(*) AS n FROM weeks WHERE athlete_id = $1', [w.A.athleteId])).toBe(1);
    expect((await budget()).reserved).toBe('150000');
  });

  it('dez criações simultâneas: nunca mais de uma reserva', async () => {
    const start = nextStart();
    const rs = await Promise.all(Array.from({ length: 10 }, () => createWeek(w, body(start))));
    expect(rs.filter((r) => r.status === 202)).toHaveLength(1);
    expect((await budget()).reserved).toBe('150000');
    expect(await aiRows()).toHaveLength(1);
  });

  it('mesma Idempotency-Key reenviada ao mesmo tempo e depois: uma semana, uma reserva, mesma resposta', async () => {
    const h = idem();
    const start = nextStart();
    const rs = await Promise.all([createWeek(w, body(start), { headers: h }), createWeek(w, body(start), { headers: h })]);
    const later = await createWeek(w, body(start), { headers: h });
    const ok = [...rs, later].filter((r) => r.status === 202);
    expect(ok.length).toBeGreaterThanOrEqual(2);
    expect(new Set(ok.map((r) => JSON.stringify(r.body))).size).toBe(1);
    expect(await count(w, 'SELECT count(*) AS n FROM weeks WHERE athlete_id = $1', [w.A.athleteId])).toBe(1);
    expect(await aiRows()).toHaveLength(1);
  });

  it('criação que falha depois da reserva (sem trabalho gravado) não deixa reserva: tudo desfeito na mesma transação', async () => {
    const before = await budget();
    const r = await createWeek(w, { startDate: nextStart(), intent: 'pico', startedFrom: 'ai', restrictionConfirmed: true }); // pico sem fase anterior: recusado antes da reserva
    expect(r.status).toBe(422);
    expect(await budget()).toEqual(before);
    expect(await aiRows()).toHaveLength(0);
  });
});

describe('trabalhador repetido e queda no meio', () => {
  const handler = () => TenantJob(w.ai.db, (p) => w.ai.app.get(AiWeekWorker).handle(p));

  it('o mesmo trabalho entregue duas vezes ao mesmo tempo: uma chamada à IA, um custo', async () => {
    const r = await createWeek(w, body(nextStart()));
    const job = { data: { tenantId: w.A.tenantId, objectId: r.body.aiRequestId, requestId: 'teste' } };
    await Promise.all([handler()([job]), handler()([job])]);
    await handler()([job]);
    expect(w.ai.fake.calls).toBe(1);
    expect((await aiRows())[0]).toMatchObject({ status: 'succeeded' });
    expect((await budget()).reserved).toBe('0');
    expect(await count(w, "SELECT count(*) AS n FROM audit_log WHERE action = 'ai.call' AND object_id = $1", [r.body.aiRequestId])).toBe(1);
  });

  it('processo cai no meio (pedido fica running): a varredura fecha, devolve a reserva e cobra uma vez, mesmo com dois varredores', async () => {
    const r = await createWeek(w, body(nextStart()));
    await w.ai.db.asTenant(w.A.tenantId, () => w.ai.service.markRunning(r.body.aiRequestId)); // o trabalhador começou e morreu
    await w.admin.query("UPDATE ai_requests SET created_at = now() - interval '2 hours' WHERE id = $1", [r.body.aiRequestId]);
    const runner = w.ai.app.get(SweepRunner);
    await Promise.all([runner.runAll(), runner.runAll()]);
    await runner.runAll();
    expect((await aiRows())[0]).toMatchObject({ status: 'failed', cost: '150000' }); // pedido que saiu e não voltou cobra a reserva (L-102)
    expect(await budget()).toEqual({ reserved: '0', spent: '150000' });
  });

  it('pedido que nunca saiu (queued) e ficou velho: a varredura devolve a reserva sem cobrar', async () => {
    const r = await createWeek(w, body(nextStart()));
    await w.admin.query("UPDATE ai_requests SET created_at = now() - interval '2 hours' WHERE id = $1", [r.body.aiRequestId]);
    await w.ai.app.get(SweepRunner).runAll();
    expect((await aiRows())[0]).toMatchObject({ status: 'failed', cost: '0' });
    expect(await budget()).toEqual({ reserved: '0', spent: '0' });
  });

  it('varredura fecha o pedido enquanto o trabalhador ainda gera: o trabalhador não grava a árvore nem cobra de novo', async () => {
    const r = await createWeek(w, body(nextStart()));
    const orig = w.ai.fake.generateWeek.bind(w.ai.fake);
    w.ai.fake.generateWeek = async (req, ctx) => {
      await w.admin.query("UPDATE ai_requests SET created_at = now() - interval '2 hours' WHERE id = $1", [r.body.aiRequestId]);
      await w.ai.app.get(SweepRunner).runAll(); // fecha o pedido no meio da chamada
      return orig(req, ctx);
    };
    try {
      await handler()([{ data: { tenantId: w.A.tenantId, objectId: r.body.aiRequestId, requestId: 'teste' } }]);
    } finally {
      delete (w.ai.fake as any).generateWeek;
    }
    expect((await aiRows())[0]).toMatchObject({ status: 'failed', cost: '150000' });
    expect(await count(w, 'SELECT count(*) AS n FROM week_days WHERE version_id = $1', [r.body.versionId])).toBe(0);
    expect(await budget()).toEqual({ reserved: '0', spent: '150000' });
  });
});
