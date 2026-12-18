/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-025, critérios 1, 3 e 7: faixas (na API e no banco), várias medidas no mesmo dia, paginação e filtro da rota 92.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantConsent } from '../support/seed-full.js';
import { newAthlete } from '../training/harness.js';
import { asApp, buildBodyWorld, count, listMeasurements, measOp, measRow, syncBatch, type BodyWorld } from './support.js';

let w: BodyWorld;
beforeAll(async () => { w = await buildBodyWorld('meas_main'); }, 120_000);
afterAll(async () => { await w?.close(); });

/** Aluno novo da equipe A, vinculado ao treinador, com (f) `health_diary` concedida. */
async function diaryAthlete() {
  const a = await newAthlete(w as any, w.A);
  await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
  return a;
}

describe('faixas (critério 1)', () => {
  it('peso 19,9 e 400,1 e circunferência 9,9 e 300,1: rejected VALIDATION e nada gravado', async () => {
    const cases: Array<Record<string, number>> = [{ weightKg: 19.9 }, { weightKg: 400.1 }, { waistCm: 9.9 }, { waistCm: 300.1 }, { thighCm: 9.9 }, { thighCm: 300.1 }];
    for (const data of cases) {
      const id = randomUUID();
      const r = await syncBatch(w, [measOp(id, data)]);
      expect(r.body.results[0], JSON.stringify(data)).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
      expect(await measRow(w, id), JSON.stringify(data)).toBeUndefined();
    }
  });

  it('peso 20,0 e 400,0 e circunferência 10,0 e 300,0 passam e ficam com 1 casa', async () => {
    const lo = randomUUID();
    const hi = randomUUID();
    const r = await syncBatch(w, [measOp(lo, { weightKg: 20, waistCm: 10, thighCm: 10 }), measOp(hi, { weightKg: 400, waistCm: 300, thighCm: 300 })]);
    expect(r.body.results.map((x: any) => x.result)).toEqual(['applied', 'applied']);
    expect([(await measRow(w, lo)).weight_kg, (await measRow(w, lo)).waist_cm, (await measRow(w, lo)).thigh_cm]).toEqual(['20.0', '10.0', '10.0']);
    expect([(await measRow(w, hi)).weight_kg, (await measRow(w, hi)).waist_cm, (await measRow(w, hi)).thigh_cm]).toEqual(['400.0', '300.0', '300.0']);
  });

  it('o banco também recusa fora da faixa por CHECK (INSERT direto como app)', async () => {
    const ins = (weight: number, waist: number | null) =>
      asApp(w, w.A.tenantId, `INSERT INTO body_measurements (tenant_id, athlete_id, measured_on, weight_kg, waist_cm) VALUES ($1, $2, '2027-01-08', $3, $4)`,
        [w.A.tenantId, w.A.athleteId, weight, waist]);
    for (const [weight, waist] of [[19.9, null], [400.1, null], [80, 9.9], [80, 300.1]] as const) expect(await ins(weight, waist), `${weight} ${waist}`).toBe('23514');
    for (const [weight, waist] of [[20, 10], [400, 300]] as const) expect(await ins(weight, waist), `${weight} ${waist}`).toBe('ok');
  });
});

describe('várias medidas na mesma data (critério 3)', () => {
  it('duas operações com ids diferentes no mesmo dia: as duas gravam e a rota 92 devolve a mais recente primeiro', async () => {
    const a = await diaryAthlete();
    const first = randomUUID();
    const second = randomUUID();
    expect((await syncBatch(w, [measOp(first, { weightKg: 80 })], a.token)).body.results[0].result).toBe('applied');
    expect((await syncBatch(w, [measOp(second, { weightKg: 79.6 })], a.token)).body.results[0].result).toBe('applied');
    const r = await listMeasurements(w, a.token);
    expect(r.status).toBe(200);
    expect(r.body.items.map((m: any) => [m.id, m.measuredOn, m.weightKg])).toEqual([[second, '2026-11-08', 79.6], [first, '2026-11-08', 80]]);
    expect(r.body.nextCursor).toBeNull();
    const item = r.body.items[0];
    expect(Object.keys(item).sort()).toEqual(['armCm', 'chestCm', 'createdAt', 'hipCm', 'id', 'measuredOn', 'rev', 'thighCm', 'waistCm', 'weightKg']);
    expect([item.waistCm, item.hipCm, item.rev, typeof item.createdAt]).toEqual([82, null, 1, 'string']);
  });
});

describe('paginação e filtro (critério 7)', () => {
  let a: { id: string; token: string };
  let expected: string[];

  beforeAll(async () => {
    a = await diaryAthlete();
    // 120 linhas em 40 dias (3 por dia). Em cada dia, duas linhas têm o mesmo received_at: o id decide a ordem entre elas.
    await w.admin.query(
      `INSERT INTO body_measurements (id, tenant_id, athlete_id, measured_on, weight_kg, received_at)
       SELECT gen_random_uuid(), $1, $2, date '2027-01-01' + (g / 3), 70 + (g % 30) / 10.0,
              timestamptz '2027-03-01T10:00:00Z' + CASE WHEN g % 3 = 2 THEN interval '1 minute' ELSE interval '0' END
       FROM generate_series(0, 119) AS g`,
      [w.A.tenantId, a.id],
    );
    expected = (await w.admin.query(
      'SELECT id FROM body_measurements WHERE athlete_id = $1 ORDER BY measured_on DESC, received_at DESC, id DESC', [a.id],
    )).rows.map((r) => r.id as string);
  });

  it('limit=100 devolve 100 e nextCursor; a segunda página 20 e nextCursor null, sem repetição nem falta, na ordem definida', async () => {
    const p1 = await listMeasurements(w, a.token, 'me', '?limit=100');
    expect([p1.status, p1.body.items.length, typeof p1.body.nextCursor]).toEqual([200, 100, 'string']);
    const p2 = await listMeasurements(w, a.token, 'me', `?limit=100&cursor=${p1.body.nextCursor}`);
    expect([p2.status, p2.body.items.length, p2.body.nextCursor]).toEqual([200, 20, null]);
    const ids = [...p1.body.items, ...p2.body.items].map((m: any) => m.id);
    expect(new Set(ids).size).toBe(120);
    expect(ids).toEqual(expected);
  });

  it('páginas pequenas percorrem a mesma ordem (cursor no meio de um dia com received_at igual)', async () => {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const r = await listMeasurements(w, a.token, 'me', `?limit=7${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      ids.push(...r.body.items.map((m: any) => m.id));
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(ids).toEqual(expected);
  });

  it('from e to filtram measured_on, inclusive', async () => {
    const r = await listMeasurements(w, a.token, 'me', '?from=2027-01-05&to=2027-01-10&limit=100');
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(18); // 6 dias x 3
    expect(new Set(r.body.items.map((m: any) => m.measuredOn))).toEqual(new Set(['2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10']));
    expect((await listMeasurements(w, a.token, 'me', '?from=2027-02-09')).body.items).toHaveLength(3); // último dia
    expect((await listMeasurements(w, a.token, 'me', '?to=2027-01-01')).body.items).toHaveLength(3); // primeiro dia
  });

  it('limit=101, from mal escrito e cursor quebrado: 400; from depois de to: 422 (L-89, L-130)', async () => {
    const code = (r: any) => [r.status, r.body?.error?.code];
    expect(code(await listMeasurements(w, a.token, 'me', '?limit=101'))).toEqual([400, 'VALIDATION_FAILED']);
    expect(code(await listMeasurements(w, a.token, 'me', '?from=2027-13-01'))).toEqual([400, 'VALIDATION_FAILED']);
    expect(code(await listMeasurements(w, a.token, 'me', '?cursor=nao-e-cursor'))).toEqual([400, 'VALIDATION_FAILED']);
    const ghost = Buffer.from(JSON.stringify({ id: randomUUID() })).toString('base64url');
    expect(code(await listMeasurements(w, a.token, 'me', `?cursor=${ghost}`))).toEqual([400, 'VALIDATION_FAILED']);
    expect(code(await listMeasurements(w, a.token, 'me', '?from=2027-01-10&to=2027-01-05'))).toEqual([422, 'VALIDATION_FAILED']);
    expect(await count(w, 'SELECT count(*) AS n FROM body_measurements WHERE athlete_id = $1', [a.id])).toBe(120);
  });
});
