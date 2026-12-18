/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-023, critério 9: entidade `meal` da sincronização (idempotência, revisão, lápide, conflito de id, validação, lote parcial).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openHealth } from '../support/health-text.js';
import { buildMediaWorld, mealOp, photoRow, syncBatch, uploadMeal, type MediaWorld } from '../media/support.js';
import { newAthlete } from '../training/harness.js';
import { grantConsent } from '../support/seed-full.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('meals_sync'); }, 120_000);
afterAll(async () => { await w?.close(); });

const openMeal = <T extends { tenant_id: string; description_enc: Uint8Array | null }>(id: string, r: T) => {
  const { tenant_id: tenantId, description_enc, ...rest } = r;
  return { ...rest, description: openHealth('meals', tenantId, id, description_enc) ?? '' }; // a descrição fica cifrada (migração 031)
};
/** Linha da refeição com a descrição aberta; `undefined` quando a linha não existe. */
const row = async (id: string): Promise<any> => {
  const r = (await w.admin.query('SELECT athlete_id, client_rev, tenant_id, description_enc, kcal, protein_g::text AS protein_g, photo_id, deleted_at, eaten_at FROM meals WHERE id = $1', [id])).rows[0];
  return r ? openMeal(id, r) : undefined;
};

describe('operação meal', () => {
  it('o mesmo lote duas vezes: applied e depois duplicate, com uma linha; gramas com 1 casa', async () => {
    const o = mealOp(randomUUID(), {});
    const first = (await syncBatch(w, [o])).body.results[0];
    expect(first).toMatchObject({ seq: o.seq, result: 'applied', serverRev: 1 });
    expect([first.clamped, first.photoDropped]).toEqual([undefined, undefined]);
    expect((await syncBatch(w, [o])).body.results[0]).toMatchObject({ result: 'duplicate', serverRev: 1 });
    const r = await row(o.id);
    expect([r.athlete_id, r.client_rev, r.kcal, r.protein_g]).toEqual([w.A.athleteId, 1, 650, '32.3']);
  });

  it('rev 2 altera; rev 1 depois devolve stale', async () => {
    const id = randomUUID();
    await syncBatch(w, [mealOp(id, {})]);
    expect((await syncBatch(w, [mealOp(id, { description: 'Editada' }, { rev: 2 })])).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    expect((await syncBatch(w, [mealOp(id, { description: 'Velha' }, { rev: 1 })])).body.results[0]).toMatchObject({ result: 'stale', serverRev: 2 });
    expect((await row(id)).description).toBe('Editada');
  });

  it('apagar zera descrição, valores e photo_id, mantém a linha com deleted_at e manda a foto para deleting; repetir é duplicate', async () => {
    const photoId = await uploadMeal(w);
    const id = randomUUID();
    await syncBatch(w, [mealOp(id, { photoId })]);
    expect((await syncBatch(w, [mealOp(id, null, { rev: 2, deleted: true })])).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    const r = await row(id);
    expect([r.description, r.kcal, r.protein_g, r.photo_id, r.deleted_at !== null, r.client_rev]).toEqual(['', null, null, null, true, 2]);
    expect((await photoRow(w, photoId))?.status).toBe('deleting');
    expect((await syncBatch(w, [mealOp(id, null, { rev: 3, deleted: true })])).body.results[0]).toMatchObject({ result: 'duplicate' });
    expect((await syncBatch(w, [mealOp(id, {}, { rev: 4 })])).body.results[0]).toMatchObject({ result: 'stale', serverRev: 2 }); // refeição apagada não volta
    expect((await syncBatch(w, [mealOp(randomUUID(), null, { deleted: true })])).body.results[0]).toMatchObject({ result: 'duplicate' }); // inexistente
  });

  it('eatenAt mais de 24 h no futuro vira agora, com clamped', async () => {
    const id = randomUUID();
    const r = await syncBatch(w, [mealOp(id, { eatenAt: new Date(Date.now() + 25 * 3_600_000).toISOString() })]);
    expect(r.body.results[0]).toMatchObject({ result: 'applied', clamped: true });
    expect(Math.abs(new Date((await row(id)).eaten_at).getTime() - Date.now())).toBeLessThan(60_000);
  });

  it('id de outro aluno da equipe ou de outra equipe: ID_CONFLICT e a linha original intacta (sem 500)', async () => {
    const other = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, other.id, 'health_diary');
    const id = randomUUID();
    await syncBatch(w, [mealOp(id, { description: 'Do outro aluno' })], other.token);
    const r1 = await syncBatch(w, [mealOp(id, { description: 'Tentativa' }, { rev: 2 })]);
    expect(r1.body.results[0]).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT' });
    expect([(await row(id)).description, (await row(id)).athlete_id]).toEqual(['Do outro aluno', other.id]);
    expect((await syncBatch(w, [mealOp(id, null, { rev: 3, deleted: true })])).body.results[0]).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT' });
    const r2 = await syncBatch(w, [mealOp(w.B.ids.mealId!, {}, { rev: 5 })]);
    expect([r2.status, r2.body.results[0]]).toEqual([200, expect.objectContaining({ result: 'rejected', code: 'ID_CONFLICT' })]);
    expect((await row(w.B.ids.mealId!)).description).toBe('Refeição de exemplo');
  });

  it('descrição de 501 caracteres, kcal -1, eatenAt inválido e campo a mais (athleteId): VALIDATION', async () => {
    for (const data of [{ description: 'x'.repeat(501) }, { kcal: -1 }, { eatenAt: 'ontem' }, { athleteId: w.B.athleteId }]) {
      const id = randomUUID();
      expect((await syncBatch(w, [mealOp(id, data)])).body.results[0], JSON.stringify(Object.keys(data))).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
      expect(await row(id)).toBeUndefined();
    }
  });

  it('lote de 100 com um id de outra equipe no meio: as outras 99 são aplicadas', async () => {
    const ops = Array.from({ length: 100 }, (_, i) => mealOp(i === 50 ? w.B.ids.mealId! : randomUUID(), { description: `Item ${i}` }, { rev: i === 50 ? 9 : 1 }));
    const r = await syncBatch(w, ops);
    expect(r.status).toBe(200);
    const results = r.body.results as any[];
    expect(results.filter((x) => x.result === 'applied')).toHaveLength(99);
    expect(results[50]).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT' });
  });
});
