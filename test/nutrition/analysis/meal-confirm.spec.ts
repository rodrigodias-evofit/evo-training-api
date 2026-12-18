/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-024, critérios 10 e 11: confirmar a estimativa (só o valor confirmado entra no resumo do dia) e apagar ou revogar sem erro de FK.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openHealth } from '../../support/health-text.js';
import { api } from '../../support/app.js';
import { drainPurge, mealOp, syncBatch } from '../../media/support.js';
import { aiRequest, analysisRows, analyze, buildAnalysisWorld, code, confirm, drainMeal, mealWithPhoto, setFlag, student, type AnalysisWorld, type Student } from './support.js';

let w: AnalysisWorld;
beforeAll(async () => {
  w = await buildAnalysisWorld('meal_confirm');
  await setFlag(w, true);
}, 120_000);
afterAll(async () => { await w?.close(); });

const EMPTY = { kcal: null, proteinG: null, carbsG: null, fatG: null };
const summary = (s: Student, date: string) => api<any>(w.app, 'GET', `/v1/athletes/me/meals/summary?date=${date}`, { token: s.token });
/** Refeição com foto e análise `ready`. */
async function readyMeal(s: Student, data: Record<string, unknown> = {}) {
  const m = await mealWithPhoto(w, s, { data });
  const r = await analyze(w, s.token, m.mealId);
  expect(r.status).toBe(202);
  await drainMeal(w);
  expect((await analysisRows(w, m.mealId)).at(-1)?.status).toBe('ready');
  return { ...m, analysisId: r.body.analysisId as string, aiRequestId: r.body.aiRequestId as string };
}

describe('critério 10: confirmação', () => {
  it('ready + valores editados: a refeição recebe os valores, source ai, confirmed, revisão maior; análise confirmed; o resumo do dia passa a somar', async () => {
    const s = await student(w);
    const day = '2026-11-10';
    const { mealId, analysisId } = await readyMeal(s, { eatenAt: `${day}T15:00:00.000Z`, ...EMPTY });
    const before = await summary(s, day);
    expect(before.body.totals).toEqual({ kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }); // a estimativa (465) não soma enquanto não é confirmada
    const revBefore = (await w.admin.query('SELECT client_rev FROM meals WHERE id = $1', [mealId])).rows[0].client_rev as number;

    const r = await confirm(w, s.token, mealId, { kcal: 500, proteinG: 40.26, carbsG: 50, fatG: 10, description: 'Prato conferido' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: mealId, kcal: 500, proteinG: 40.3, carbsG: 50, fatG: 10, description: 'Prato conferido', source: 'ai', confirmed: true });
    expect(r.body.rev).toBeGreaterThan(revBefore);
    expect(r.body.analysis).toMatchObject({ id: analysisId, status: 'confirmed', kcalEst: 465 });
    const { tenant_id, description_enc, ...stored } = (await w.admin.query('SELECT kcal, protein_g::text AS p, source, confirmed, client_rev, tenant_id, description_enc FROM meals WHERE id = $1', [mealId])).rows[0];
    const row = { ...stored, description: openHealth('meals', tenant_id, mealId, description_enc) };
    expect(row).toEqual({ kcal: 500, p: '40.3', source: 'ai', confirmed: true, client_rev: r.body.rev, description: 'Prato conferido' });
    expect((await analysisRows(w, mealId))[0].status).toBe('confirmed');
    const after = await summary(s, day);
    expect(after.body.totals).toEqual({ kcal: 500, proteinG: 40.3, carbsG: 50, fatG: 10 });

    // sem descrição: a descrição fica como estava
    const other = await readyMeal(s, { eatenAt: '2026-11-11T15:00:00.000Z', description: 'Descrição original' });
    expect((await confirm(w, s.token, other.mealId, { kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 })).body.description).toBe('Descrição original');
  });

  it('sem análise ready: 409 CONFLICT (nenhuma, pendente ou já confirmada)', async () => {
    const s = await student(w);
    const none = await mealWithPhoto(w, s);
    expect(code(await confirm(w, s.token, none.mealId, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }))).toEqual([409, 'CONFLICT']);
    expect((await analyze(w, s.token, none.mealId)).status).toBe(202);
    expect(code(await confirm(w, s.token, none.mealId, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }))).toEqual([409, 'CONFLICT']); // pending
    await drainMeal(w);
    expect((await confirm(w, s.token, none.mealId, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 })).status).toBe(200);
    expect(code(await confirm(w, s.token, none.mealId, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }))).toEqual([409, 'CONFLICT']); // já confirmada
  });

  it('valores negativos, kcal acima de 10.000 ou campo a mais: 400 VALIDATION_FAILED (formato, como o contrato); nada muda', async () => {
    const s = await student(w);
    const { mealId } = await readyMeal(s);
    for (const body of [{ kcal: -1, proteinG: 1, carbsG: 1, fatG: 1 }, { kcal: 10001, proteinG: 1, carbsG: 1, fatG: 1 }, { kcal: 1, proteinG: -0.1, carbsG: 1, fatG: 1 }, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1, source: 'ai' }]) {
      expect(code(await confirm(w, s.token, mealId, body)), JSON.stringify(body)).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect((await analysisRows(w, mealId))[0].status).toBe('ready');
  });

  it('refeição de outro aluno e de outra equipe: 404', async () => {
    const s = await student(w);
    const { mealId } = await readyMeal(s);
    const sameTeam = await student(w);
    const otherTeam = await student(w, { t: w.B });
    for (const t of [sameTeam.token, otherTeam.token]) expect(code(await confirm(w, t, mealId, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }))).toEqual([404, 'NOT_FOUND']);
    expect((await analysisRows(w, mealId))[0].status).toBe('ready');
  });
});

describe('critério 11: apagar e revogar', () => {
  it('apagar a refeição (lápide pela sincronização) remove antes as análises; a foto é purgada do armazenamento', async () => {
    const s = await student(w);
    const { mealId, photoId } = await readyMeal(s);
    const key = (await w.admin.query('SELECT storage_key FROM photos WHERE id = $1', [photoId])).rows[0].storage_key;
    const r = await syncBatch(w, [mealOp(mealId, null, { rev: 2, deleted: true })], s.token);
    expect(r.body.results[0]).toMatchObject({ result: 'applied' });
    expect(await analysisRows(w, mealId)).toEqual([]);
    await drainPurge(w);
    expect((await w.admin.query('SELECT 1 FROM photos WHERE id = $1', [photoId])).rows).toEqual([]);
    expect(await w.store.exists(key)).toBe(false);
  });

  it('apagar a foto (rota 91) com análise pendente: a análise sai antes, o pedido de IA é acertado sem custo e o trabalho não chama a IA', async () => {
    const s = await student(w);
    const { mealId, photoId } = await mealWithPhoto(w, s);
    const r = await analyze(w, s.token, mealId);
    expect((await api<any>(w.app, 'DELETE', `/v1/photos/${photoId}`, { token: s.token })).status).toBe(204);
    expect(await analysisRows(w, mealId)).toEqual([]);
    expect(await aiRequest(w, r.body.aiRequestId)).toMatchObject({ status: 'failed', cost: '0' });
    w.fake.reset();
    await drainMeal(w);
    expect(w.fake.calls).toBe(0);
    await drainPurge(w);
    expect((await w.admin.query('SELECT 1 FROM photos WHERE id = $1', [photoId])).rows).toEqual([]);
    expect((await w.admin.query('SELECT photo_id FROM meals WHERE id = $1', [mealId])).rows[0].photo_id).toBeNull();
  });

  it('trocar a foto da refeição (ou tirá-la) remove as análises da foto antiga, e a foto antiga vai para deleting', async () => {
    const s = await student(w);
    const { mealId, photoId } = await readyMeal(s);
    const swap = await syncBatch(w, [mealOp(mealId, { photoId: null }, { rev: 2 })], s.token);
    expect(swap.body.results[0]).toMatchObject({ result: 'applied' });
    expect(await analysisRows(w, mealId)).toEqual([]);
    expect((await w.admin.query('SELECT status FROM photos WHERE id = $1', [photoId])).rows[0].status).toBe('deleting');
  });

  it('revogar (f) com eraseData remove as análises; revogar (b) apaga a estimativa das análises abertas', async () => {
    const a = await student(w);
    const m1 = await readyMeal(a);
    expect((await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token: a.token, body: { kind: 'health_diary', textVersion: 2, decision: 'revoked', eraseData: true } })).status).toBe(200);
    expect(await analysisRows(w, m1.mealId)).toEqual([]);

    const b = await student(w);
    const ready = await readyMeal(b);
    const pending = await mealWithPhoto(w, b);
    expect((await analyze(w, b.token, pending.mealId)).status).toBe(202);
    const confirmed = await readyMeal(b);
    expect((await confirm(w, b.token, confirmed.mealId, { kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 })).status).toBe(200);
    expect((await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token: b.token, body: { kind: 'meal_ai', textVersion: 2, decision: 'revoked' } })).status).toBe(200);
    for (const id of [ready.mealId, pending.mealId]) {
      expect((await analysisRows(w, id))[0]).toMatchObject({ status: 'discarded', failure_code: 'CONSENT_REVOKED', kcal_est: null, foods: null, margin_pct: null });
    }
    expect((await analysisRows(w, confirmed.mealId))[0].status).toBe('confirmed'); // o valor confirmado já é da refeição
    w.fake.reset();
    await drainMeal(w);
    expect(w.fake.calls).toBe(0); // o trabalho da análise pendente acha a análise descartada e não chama a IA
  });
});
