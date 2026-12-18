/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-025, critérios 2 e 8: datas aceitas e a entidade `measurement` da sincronização (idempotência, revisão, apagar, conflito de id).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantConsent } from '../support/seed-full.js';
import { newAthlete } from '../training/harness.js';
import { buildBodyWorld, count, measOp, measRow, syncBatch, utcDay, type BodyWorld } from './support.js';

let w: BodyWorld;
beforeAll(async () => { w = await buildBodyWorld('meas_sync'); }, 120_000);
afterAll(async () => { await w?.close(); });

describe('datas (critério 2)', () => {
  it('data inexistente, mês 13, antes de 2000-01-01 e depois de amanhã (UTC): rejected VALIDATION e nada gravado', async () => {
    const now = w.clock.now();
    for (const measuredOn of ['2027-02-30', '2026-13-01', '1999-12-31', utcDay(now, 2), '2027-1-08', '08/01/2027']) {
      const id = randomUUID();
      expect((await syncBatch(w, [measOp(id, { measuredOn })])).body.results[0], measuredOn).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
      expect(await measRow(w, id), measuredOn).toBeUndefined();
    }
  });

  it('2000-01-01, hoje e amanhã (UTC) são aceitos; o limite segue o relógio do servidor', async () => {
    const now = w.clock.now();
    for (const measuredOn of ['2000-01-01', utcDay(now, 0), utcDay(now, 1)]) {
      const id = randomUUID();
      expect((await syncBatch(w, [measOp(id, { measuredOn })])).body.results[0], measuredOn).toMatchObject({ result: 'applied', serverRev: 1 });
      expect((await measRow(w, id)).measured_on).toBe(measuredOn);
    }
    const later = utcDay(now, 3);
    expect((await syncBatch(w, [measOp(randomUUID(), { measuredOn: later })])).body.results[0]).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
    w.clock.offsetMs = 2 * 86_400_000;
    try {
      expect((await syncBatch(w, [measOp(randomUUID(), { measuredOn: later })])).body.results[0]).toMatchObject({ result: 'applied' });
    } finally {
      w.clock.offsetMs = 0;
    }
  });
});

describe('operação measurement (critério 8)', () => {
  it('o mesmo lote duas vezes: applied e depois duplicate, com uma linha; valores arredondados a 1 casa', async () => {
    const o = measOp(randomUUID(), { weightKg: 78.94, waistCm: 82.25, thighCm: 55.04 });
    expect((await syncBatch(w, [o])).body.results[0]).toMatchObject({ seq: o.seq, result: 'applied', serverRev: 1 });
    expect((await syncBatch(w, [o])).body.results[0]).toMatchObject({ result: 'duplicate', serverRev: 1 });
    expect(await count(w, 'SELECT count(*) AS n FROM body_measurements WHERE id = $1', [o.id])).toBe(1);
    const r = await measRow(w, o.id);
    expect([r.athlete_id, r.tenant_id, r.client_rev, r.weight_kg, r.waist_cm, r.thigh_cm]).toEqual([w.A.athleteId, w.A.tenantId, 1, '78.9', '82.3', '55.0']);
  });

  it('rev 2 altera; rev 1 depois devolve stale e não muda nada', async () => {
    const id = randomUUID();
    await syncBatch(w, [measOp(id, { weightKg: 80 })]);
    expect((await syncBatch(w, [measOp(id, { weightKg: 79.5, measuredOn: '2026-11-09' }, { rev: 2 })])).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    expect((await syncBatch(w, [measOp(id, { weightKg: 90 }, { rev: 1 })])).body.results[0]).toMatchObject({ result: 'stale', serverRev: 2 });
    const r = await measRow(w, id);
    expect([r.client_rev, r.weight_kg, r.measured_on]).toEqual([2, '79.5', '2026-11-09']);
  });

  it('apagar remove a linha (sem lápide); reenviado devolve duplicate; apagar id inexistente devolve duplicate', async () => {
    const id = randomUUID();
    await syncBatch(w, [measOp(id, {})]);
    const del = measOp(id, null, { rev: 2, deleted: true });
    expect((await syncBatch(w, [del])).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    expect(await count(w, 'SELECT count(*) AS n FROM body_measurements WHERE id = $1', [id])).toBe(0);
    expect((await syncBatch(w, [del])).body.results[0]).toMatchObject({ result: 'duplicate' });
    expect((await syncBatch(w, [measOp(randomUUID(), null, { deleted: true })])).body.results[0]).toMatchObject({ result: 'duplicate' });
  });

  it('id de outro aluno da equipe ou de outra equipe: rejected ID_CONFLICT e a linha original intacta (sem 500)', async () => {
    const other = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, other.id, 'health_diary');
    const id = randomUUID();
    expect((await syncBatch(w, [measOp(id, { weightKg: 66.6 })], other.token)).body.results[0].result).toBe('applied');
    const r1 = await syncBatch(w, [measOp(id, { weightKg: 99 }, { rev: 2 })]);
    expect([r1.status, r1.body.results[0]]).toEqual([200, expect.objectContaining({ result: 'rejected', code: 'ID_CONFLICT' })]);
    expect([(await measRow(w, id)).weight_kg, (await measRow(w, id)).athlete_id, (await measRow(w, id)).client_rev]).toEqual(['66.6', other.id, 1]);
    // apagar a linha de outro aluno não apaga nada (a resposta não revela a linha)
    expect((await syncBatch(w, [measOp(id, null, { rev: 3, deleted: true })])).body.results[0]).toMatchObject({ result: 'duplicate' });
    expect(await measRow(w, id)).toBeDefined();
    // outra equipe: a RLS esconde a linha
    const bId = w.B.ids.measurementId!;
    const r2 = await syncBatch(w, [measOp(bId, { weightKg: 99 }, { rev: 5 })]);
    expect([r2.status, r2.body.results[0]]).toEqual([200, expect.objectContaining({ result: 'rejected', code: 'ID_CONFLICT' })]);
    expect((await syncBatch(w, [measOp(bId, null, { rev: 6, deleted: true })])).body.results[0]).toMatchObject({ result: 'duplicate' });
    const b = await measRow(w, bId);
    expect([b.weight_kg, b.athlete_id, b.client_rev]).toEqual(['70.0', w.B.athleteId, 1]);
  });

  it('athleteId dentro de data é recusado (VALIDATION); a linha gravada é sempre do aluno do token', async () => {
    const id = randomUUID();
    expect((await syncBatch(w, [measOp(id, { athleteId: w.B.athleteId })])).body.results[0]).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
    expect(await measRow(w, id)).toBeUndefined();
    const ok = randomUUID();
    await syncBatch(w, [measOp(ok, {})]);
    expect((await measRow(w, ok)).athlete_id).toBe(w.A.athleteId);
  });

  it('peso ausente, texto no lugar de número e circunferência ausente: VALIDATION', async () => {
    const base = measOp(randomUUID(), {}).data as Record<string, unknown>;
    const { waistCm, ...noWaist } = base;
    void waistCm;
    for (const data of [{ ...base, weightKg: null }, { ...base, weightKg: '80' }, noWaist]) {
      const o = { ...measOp(randomUUID(), {}), data };
      expect((await syncBatch(w, [o])).body.results[0]).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
      expect(await measRow(w, o.id)).toBeUndefined();
    }
  });

  it('lote de 50 com um id de outra equipe e um peso inválido no meio: as outras 48 são aplicadas', async () => {
    const ops = Array.from({ length: 50 }, (_, i) =>
      i === 20 ? measOp(w.B.ids.measurementId!, {}, { rev: 9 }) : i === 30 ? measOp(randomUUID(), { weightKg: 401 }) : measOp(randomUUID(), { weightKg: 60 + i / 10 }));
    const r = await syncBatch(w, ops);
    expect(r.status).toBe(200);
    expect((r.body.results as any[]).filter((x) => x.result === 'applied')).toHaveLength(48);
    expect(r.body.results[20]).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT' });
    expect(r.body.results[30]).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
  });

  it('treinador não grava medida: rejected PERMISSION', async () => {
    const id = randomUUID();
    const r = await syncBatch(w, [measOp(id, {})], w.A.tokens.coach);
    if (r.status === 200) expect(r.body.results[0]).toMatchObject({ result: 'rejected' });
    else expect(r.status).toBe(403);
    expect(await measRow(w, id)).toBeUndefined();
  });
});
