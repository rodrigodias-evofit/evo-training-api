/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-024, critério 4b (L-41): texto novo de `meal_ai` ou de `health_diary` faz a concessão antiga valer como não concedida nas rotas 86 e 87
// e no trabalho (`forSystem`), até o novo aceite.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../../support/app.js';
import { analysisRows, analyze, buildAnalysisWorld, confirm, consentErr, drainMeal, mealWithPhoto, setFlag, student, type AnalysisWorld, type Student } from './support.js';

let w: AnalysisWorld;
beforeAll(async () => {
  w = await buildAnalysisWorld('meal_ai_stale');
  await setFlag(w, true);
}, 120_000);
afterAll(async () => { await w?.close(); });

const publish = (kind: string) =>
  w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ($1, 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`, [kind]);
const accept = (s: Student, kind: string) =>
  api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token: s.token, body: { kind, textVersion: 3, decision: 'granted' } });
const VALUES = { kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 };

describe('critério 4b: texto de autorização antigo', () => {
  for (const kind of ['meal_ai', 'health_diary'] as const) {
    it(`${kind} versão 2 publicada: 86 e 87 dão CONSENT_REQUIRED; pedido já na fila termina sem estimativa; novo aceite reabre`, async () => {
      const s = await student(w);
      const queued = await mealWithPhoto(w, s);
      const ready = await mealWithPhoto(w, s);
      const fresh = await mealWithPhoto(w, s);
      expect((await analyze(w, s.token, ready.mealId)).status).toBe(202);
      await drainMeal(w);
      expect((await analysisRows(w, ready.mealId))[0].status).toBe('ready');
      expect((await analyze(w, s.token, queued.mealId)).status).toBe(202); // enfileirado antes da publicação

      await publish(kind);
      w.fake.reset();
      expect(consentErr(await analyze(w, s.token, fresh.mealId))).toEqual([403, 'CONSENT_REQUIRED', [kind]]);
      expect(consentErr(await confirm(w, s.token, ready.mealId, VALUES))).toEqual([403, 'CONSENT_REQUIRED', [kind]]);
      await drainMeal(w);
      expect(w.fake.sent).toBe(0);
      const [a] = await analysisRows(w, queued.mealId);
      expect(['failed', 'discarded']).toContain(a.status);
      expect(a).toMatchObject({ failure_code: 'CONSENT_REVOKED', kcal_est: null, foods: null });

      expect((await accept(s, kind)).status).toBe(200);
      expect((await confirm(w, s.token, ready.mealId, VALUES)).status).toBe(200);
      expect((await analyze(w, s.token, fresh.mealId)).status).toBe(202);
      await drainMeal(w);
      expect((await analysisRows(w, fresh.mealId))[0].status).toBe('ready');
    });
  }
});
