/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-023, critérios 8, 11 e 15: autorização (f) para gravar e ler refeição, leitura do treinador com (a) e (f), revogação com apagar e isolamento.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { jpegWithMetadata } from '../media/images.js';
import { buildMediaWorld, count, decide, drainPurge, freeUploads, link, mealOp, openUrl, syncBatch, upload, uploadMeal, type MediaWorld } from '../media/support.js';
import { newAthlete } from '../training/harness.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('meals_consent'); }, 120_000);
afterAll(async () => { await w?.close(); });

const meals = (token: string, athleteId = 'me') => api<any>(w.app, 'GET', `/v1/athletes/${athleteId}/meals`, { token });
const summary = (token: string, athleteId = 'me') => api<any>(w.app, 'GET', `/v1/athletes/${athleteId}/meals/summary?date=2027-01-04`, { token });
const consentErr = (r: { status: number; body: any }) => [r.status, r.body?.error?.code, r.body?.error?.details?.[0]?.kinds];

describe('autorização (f) (critério 8)', () => {
  it('aluno sem (f): rota 88 e operação meal respondem CONSENT_REQUIRED e nada é gravado', async () => {
    const a = await newAthlete(w as any, w.A, { health: false });
    freeUploads(w);
    const up = await upload(w, a.token, await jpegWithMetadata());
    expect(consentErr(up)).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    const s = await syncBatch(w, [mealOp(randomUUID(), {})], a.token);
    expect(s.body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });
    expect(await count(w, 'SELECT count(*) AS n FROM photos WHERE athlete_id = $1', [a.id])).toBe(0);
    expect(await count(w, 'SELECT count(*) AS n FROM meals WHERE athlete_id = $1', [a.id])).toBe(0);
    expect(consentErr(await meals(a.token))).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
  });

  it('(f) revogada depois de gravar: a leitura do próprio aluno (84, 85, 89) responde CONSENT_REQUIRED; apagar continua permitido', async () => {
    const a = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    const photoId = await uploadMeal(w, a.token);
    const mealId = randomUUID();
    expect((await syncBatch(w, [mealOp(mealId, { photoId })], a.token)).body.results[0]).toMatchObject({ result: 'applied' });
    expect((await meals(a.token)).body.items).toHaveLength(1);
    expect((await decide(w, a.token, 'health_diary', 'revoked', { eraseData: false })).status).toBe(200);
    for (const r of [await meals(a.token), await summary(a.token), await link(w, a.token, photoId)]) expect(consentErr(r)).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    const del = await syncBatch(w, [mealOp(mealId, null, { rev: 2, deleted: true })], a.token);
    expect(del.body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    expect((await api(w.app, 'DELETE', `/v1/photos/${photoId}`, { token: a.token })).status).toBe(404); // a foto já foi para deleting com a refeição
    await drainPurge(w);
  });

  it('treinador com só (a), só (f) ou nenhuma: CONSENT_REQUIRED com o que falta; com as duas: lê e grava access.health_read', async () => {
    const a = await newAthlete(w as any, w.A);
    expect(consentErr(await meals(w.A.tokens.coach, a.id))).toEqual([403, 'CONSENT_REQUIRED', ['health', 'health_diary']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health');
    expect(consentErr(await summary(w.A.tokens.coach, a.id))).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health', 'revoked');
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    expect(consentErr(await meals(w.A.tokens.coach, a.id))).toEqual([403, 'CONSENT_REQUIRED', ['health']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health');
    const before = await count(w, `SELECT count(*) AS n FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1`, [a.id]);
    const r = await meals(w.A.tokens.coach, a.id);
    expect([r.status, r.body.items]).toEqual([200, []]);
    expect((await summary(w.A.tokens.coach, a.id)).status).toBe(200);
    expect(await count(w, `SELECT count(*) AS n FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1`, [a.id])).toBe(before + 2);
  });

  it('administrador e treinador sem vínculo não leem; "me" para treinador é 404', async () => {
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health');
    expect((await meals(w.A.tokens.admin, w.A.athleteId)).status).toBe(403);
    const unlinked = await newAthlete(w as any, w.A, { link: false });
    await grantConsent(w.admin, w.A.tenantId, unlinked.id, 'health');
    await grantConsent(w.admin, w.A.tenantId, unlinked.id, 'health_diary');
    expect((await meals(w.A.tokens.coach, unlinked.id)).status).toBe(403);
    expect((await meals(w.A.tokens.coach, 'me')).status).toBe(404);
  });
});

describe('revogação com apagar (critério 11)', () => {
  it('eraseData false: nada muda e a escrita nova é recusada; eraseData true: refeições viram lápide e as fotos somem', async () => {
    const a = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    const p1 = await uploadMeal(w, a.token);
    const loose = await uploadMeal(w, a.token); // foto sem refeição
    const m1 = randomUUID();
    const m2 = randomUUID();
    await syncBatch(w, [mealOp(m1, { photoId: p1 }), mealOp(m2, { kcal: null, proteinG: null, carbsG: null, fatG: null })], a.token);
    expect((await decide(w, a.token, 'health_diary', 'revoked', { eraseData: false })).status).toBe(200);
    expect(await count(w, 'SELECT count(*) AS n FROM meals WHERE athlete_id = $1 AND deleted_at IS NULL', [a.id])).toBe(2);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1 AND status = 'active'`, [a.id])).toBe(2);
    expect((await syncBatch(w, [mealOp(randomUUID(), {})], a.token)).body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });

    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    expect((await decide(w, a.token, 'health_diary', 'revoked', { eraseData: true })).status).toBe(200);
    const rows = (await w.admin.query('SELECT deleted_at, CASE WHEN description_enc IS NULL THEN \'\' ELSE \'(cifrada)\' END AS description, kcal, protein_g, photo_id FROM meals WHERE athlete_id = $1', [a.id])).rows;
    expect(rows).toHaveLength(2);
    for (const r of rows) expect([r.deleted_at !== null, r.description, r.kcal, r.protein_g, r.photo_id]).toEqual([true, '', null, null, null]);
    const keys = (await w.admin.query('SELECT status, storage_key FROM photos WHERE id = ANY($1)', [[p1, loose]])).rows;
    expect(keys.map((k) => k.status)).toEqual(['deleting', 'deleting']);
    await drainPurge(w);
    for (const k of keys) expect(await w.store.exists(k.storage_key)).toBe(false);
    expect(await count(w, 'SELECT count(*) AS n FROM photos WHERE athlete_id = $1', [a.id])).toBe(0);
  });
});

describe('isolamento (critério 15)', () => {
  it('usuário da equipe B recebe 404 em 84, 85, 89, 90 e 91 para dados da equipe A', async () => {
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health');
    await grantConsent(w.admin, w.B.tenantId, w.B.athleteId, 'health');
    const photoId = await uploadMeal(w);
    const url = (await link(w, w.A.tokens.athlete, photoId)).body.url as string;
    for (const token of [w.B.tokens.coach, w.B.tokens.athlete]) {
      expect((await meals(token, w.A.athleteId)).status).toBe(404);
      expect((await summary(token, w.A.athleteId)).status).toBe(404);
      expect((await link(w, token, photoId)).status).toBe(404);
    }
    expect((await api(w.app, 'DELETE', `/v1/photos/${photoId}`, { token: w.B.tokens.athlete })).status).toBe(404);
    // link de A trocado para um usuário de B (assinatura não confere): 404
    expect((await openUrl(w, url.replace(`u=${w.A.tenantId}.${w.A.athleteId}`, `u=${w.B.tenantId}.${w.B.athleteId}`))).status).toBe(404);
    // B lê só as linhas de B
    const own = await meals(w.B.tokens.athlete);
    expect(own.status).toBe(200);
    expect(own.body.items.map((m: any) => m.id)).toEqual([w.B.ids.mealId]);
  });
});
