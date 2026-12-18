/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-023, critério 19 (parte da API): texto novo de `health_diary` faz a concessão antiga valer como não concedida (L-41) até o novo aceite.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { jpegWithMetadata } from '../media/images.js';
import { buildMediaWorld, count, decide, freeUploads, link, mealOp, openUrl, syncBatch, upload, uploadMeal, type MediaWorld } from '../media/support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('consent_stale'); }, 120_000);
afterAll(async () => { await w?.close(); });

const code = (r: { status: number; body: any }) => [r.status, r.body?.error?.code];

describe('texto de autorização antigo', () => {
  it('versão 2 publicada: escrita e leitura recusadas (aluno e treinador), link antigo fechado, apagar permitido; novo aceite reabre', async () => {
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health');
    const photoId = await uploadMeal(w);
    const mealId = randomUUID();
    await syncBatch(w, [mealOp(mealId, { photoId })]);
    const coachUrl = (await link(w, w.A.tokens.coach, photoId)).body.url as string;
    expect((await openUrl(w, coachUrl)).status).toBe(200);

    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health_diary', 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);

    freeUploads(w);
    expect(code(await upload(w, w.A.tokens.athlete, await jpegWithMetadata()))).toEqual([403, 'CONSENT_REQUIRED']);
    const before = await count(w, 'SELECT count(*) AS n FROM meals WHERE athlete_id = $1', [w.A.athleteId]);
    expect((await syncBatch(w, [mealOp(randomUUID(), {})])).body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });
    expect(await count(w, 'SELECT count(*) AS n FROM meals WHERE athlete_id = $1', [w.A.athleteId])).toBe(before);
    for (const t of [w.A.tokens.athlete, w.A.tokens.coach]) {
      const who = t === w.A.tokens.athlete ? 'me' : w.A.athleteId;
      expect(code(await api<any>(w.app, 'GET', `/v1/athletes/${who}/meals`, { token: t }))).toEqual([403, 'CONSENT_REQUIRED']);
      expect(code(await api<any>(w.app, 'GET', `/v1/athletes/${who}/meals/summary?date=2027-01-04`, { token: t }))).toEqual([403, 'CONSENT_REQUIRED']);
      expect(code(await link(w, t, photoId))).toEqual([403, 'CONSENT_REQUIRED']);
    }
    expect(code(await openUrl(w, coachUrl))).toEqual([403, 'CONSENT_REQUIRED']);
    const pack = await api<any>(w.app, 'GET', '/v1/athletes/me/offline-pack', { token: w.A.tokens.athlete });
    expect(pack.body?.consents?.health_diary).toBe('stale');

    // apagar continua permitido
    expect((await syncBatch(w, [mealOp(w.A.ids.mealId!, null, { rev: 2, deleted: true })])).body.results[0]).toMatchObject({ result: 'applied' });

    // novo aceite, no texto 2
    expect((await decide(w, w.A.tokens.athlete, 'health_diary', 'granted', { textVersion: 3 })).status).toBe(200);
    expect((await syncBatch(w, [mealOp(randomUUID(), {})])).body.results[0]).toMatchObject({ result: 'applied' });
    expect((await api<any>(w.app, 'GET', '/v1/athletes/me/meals', { token: w.A.tokens.athlete })).status).toBe(200);
    expect((await openUrl(w, coachUrl)).status).toBe(200);
  });
});
