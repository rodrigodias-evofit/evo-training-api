/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-023, critério 10: resumo do dia no fuso da equipe (America/Sao_Paulo no seed), só refeições confirmadas com valor somam.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sealHealth } from '../support/health-text.js';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { buildMediaWorld, mealOp, syncBatch, type MediaWorld } from '../media/support.js';
import { newAthlete } from '../training/harness.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('meal_summary'); }, 120_000);
afterAll(async () => { await w?.close(); });

describe('resumo do dia', () => {
  it('totais só das confirmadas com valor; withoutValueCount 1; 23h30 local cai no dia certo; dia vazio dá zero', async () => {
    const a = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    const none = { kcal: null, proteinG: null, carbsG: null, fatG: null };
    const ops = [
      mealOp(randomUUID(), { eatenAt: '2026-11-05T10:00:00.000Z', kind: 'breakfast', kcal: 300, proteinG: 10.5, carbsG: 40, fatG: 8 }),
      mealOp(randomUUID(), { eatenAt: '2026-11-05T15:00:00.000Z', kind: 'lunch', kcal: 700, proteinG: 35, carbsG: 80.2, fatG: 20 }),
      mealOp(randomUUID(), { eatenAt: '2026-11-06T02:30:00.000Z', kind: 'snack', kcal: 200, proteinG: 4, carbsG: 30, fatG: 6.3 }), // 23h30 de 05/11 em São Paulo
      mealOp(randomUUID(), { eatenAt: '2026-11-05T19:00:00.000Z', kind: 'dinner', ...none }),
      mealOp(randomUUID(), { eatenAt: '2026-11-06T12:00:00.000Z', kind: 'lunch', kcal: 999, proteinG: 1, carbsG: 1, fatG: 1 }), // outro dia
    ];
    const r = await syncBatch(w, ops, a.token);
    expect((r.body.results as any[]).every((x) => x.result === 'applied')).toBe(true);
    // não confirmada (a HIST-ET-024 cria esse caso): aparece na lista e não soma
    const estimateId = randomUUID();
    await w.admin.query(`INSERT INTO meals (id, tenant_id, athlete_id, eaten_at, kind, description_enc, kcal, confirmed, source) VALUES ($1, $2, $3, '2026-11-05T13:00:00Z', 'snack', $4, 5000, false, 'ai')`, [
      estimateId, w.A.tenantId, a.id, sealHealth('meals', w.A.tenantId, estimateId, 'Estimativa'),
    ]);
    const s = await api<any>(w.app, 'GET', '/v1/athletes/me/meals/summary?date=2026-11-05', { token: a.token });
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ date: '2026-11-05', timezone: 'America/Sao_Paulo', totals: { kcal: 1200, proteinG: 49.5, carbsG: 150.2, fatG: 34.3 }, confirmedCount: 4, withoutValueCount: 1 });
    expect(s.body.items).toHaveLength(5);
    expect(s.body.items.map((m: any) => m.kind)).toEqual(['breakfast', 'snack', 'lunch', 'dinner', 'snack']);
    const empty = await api<any>(w.app, 'GET', '/v1/athletes/me/meals/summary?date=2026-11-20', { token: a.token });
    expect(empty.body).toMatchObject({ totals: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }, confirmedCount: 0, withoutValueCount: 0, items: [] });
  });

  it('lista (84): filtro por dia no fuso, por id, cursor e from depois de to = 422', async () => {
    const a = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await syncBatch(w, [
      mealOp(ids[0]!, { eatenAt: '2026-10-01T12:00:00.000Z' }), mealOp(ids[1]!, { eatenAt: '2026-10-02T02:30:00.000Z' }), mealOp(ids[2]!, { eatenAt: '2026-10-02T12:00:00.000Z' }),
    ], a.token);
    const day1 = await api<any>(w.app, 'GET', '/v1/athletes/me/meals?from=2026-10-01&to=2026-10-01', { token: a.token });
    expect(day1.body.items.map((m: any) => m.id)).toEqual([ids[1], ids[0]]);
    const p1 = await api<any>(w.app, 'GET', '/v1/athletes/me/meals?limit=2', { token: a.token });
    expect(p1.body.items.map((m: any) => m.id)).toEqual([ids[2], ids[1]]);
    const p2 = await api<any>(w.app, 'GET', `/v1/athletes/me/meals?limit=2&cursor=${p1.body.nextCursor}`, { token: a.token });
    expect([p2.body.items.map((m: any) => m.id), p2.body.nextCursor]).toEqual([[ids[0]], null]);
    const byId = await api<any>(w.app, 'GET', `/v1/athletes/me/meals?mealId=${ids[0]}`, { token: a.token });
    expect(byId.body.items[0]).toMatchObject({ id: ids[0], kind: 'lunch', rev: 1, analysis: null, source: 'manual', confirmed: true, proteinG: 32.3 });
    expect((await api<any>(w.app, 'GET', '/v1/athletes/me/meals?from=2026-10-02&to=2026-10-01', { token: a.token })).status).toBe(422);
  });
});
