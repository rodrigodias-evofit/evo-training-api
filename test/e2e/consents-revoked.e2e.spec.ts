/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-028, seção "Todas as seis autorizações revogadas": o aluno revoga as seis pela rota 39 com eraseData false.
// (a) toda rota de saúde do manifesto único (test/consent/health-routes.ts) recusa com o código exato; a rota 96 recusa com FEATURE_DISABLED.
// (b) sessão, séries e resultado de WOD continuam; o treinador lê sessão e séries.
// (d) o treinador recebe CONSENT_REQUIRED nas leituras de saúde (lesão e alerta de dor).
// O item (c) é do aplicativo e não entra aqui.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SyncRateLimiter } from '../../src/platform/sync/index.js';
import { api } from '../support/app.js';
import { healthRoutes } from '../consent/health-routes.js';
import { createConsentWorld, type ConsentWorld, type RequestSpec } from '../consent/world.js';

const KINDS = ['health', 'meal_ai', 'album', 'album_coach', 'bodyfat', 'health_diary'] as const;

let w: ConsentWorld;
const code = (r: { status: number; body: any }) => [r.status, r.body?.error?.code];
const send = (spec: RequestSpec) => api<any>(w.app, spec.method, spec.path, { token: spec.as === 'athlete' ? w.athleteToken : w.coachToken, body: spec.body, headers: spec.headers });
const sync = (ops: unknown[]) => {
  (w.app.get(SyncRateLimiter) as unknown as { hits: Map<string, number[]> }).hits.clear();
  return api<any>(w.app, 'POST', '/v1/sync/batch', { token: w.athleteToken, body: { ops } });
};
let seq = 0;
const op = (entity: string, data: unknown, id: string = randomUUID()) => ({ seq: seq++, entity, id, rev: 1, deleted: false, data });

beforeAll(async () => {
  w = await createConsentWorld('allrevoked', 12);
  // As rotas 86 e 87 só deixam a autorização decidir com a chave `real_photo_ai` ligada (mesma regra de consent-revoke.spec.ts).
  await w.admin.query(`UPDATE feature_flags SET enabled = true WHERE key = 'real_photo_ai'`);
  // bodyfat só pode ser concedida com a chave `body_fat_estimate` ligada. O teste liga, concede e desliga de novo,
  // para que as seis autorizações estejam de fato concedidas antes da revogação. A rota 96 responde FEATURE_DISABLED de qualquer jeito.
  await w.admin.query(`UPDATE feature_flags SET enabled = true WHERE key = 'body_fat_estimate'`);
  for (const kind of KINDS) {
    const r = await w.decide(kind, 'granted');
    expect([kind, r.status, r.body.state]).toEqual([kind, 200, 'granted']);
  }
  await w.admin.query(`UPDATE feature_flags SET enabled = false WHERE key = 'body_fat_estimate'`);
}, 120_000);
afterAll(async () => {
  await w?.close();
});

describe('todas as seis autorizações revogadas (eraseData false)', { timeout: 120_000 }, () => {
  it('antes: com as seis concedidas, nenhuma rota de saúde do manifesto responde 403', async () => {
    for (const [key, make] of Object.entries(healthRoutes)) {
      const r = await send(make(w));
      expect(r.status, `${key} com tudo concedido: ${r.text.slice(0, 200)}`).not.toBe(403);
    }
  });

  it('a rota 39 revoga as seis com eraseData false: 200 revoked em cada uma', async () => {
    for (const kind of KINDS) {
      const r = await w.decide(kind, 'revoked', { eraseData: false });
      expect([kind, r.status, r.body.state]).toEqual([kind, 200, 'revoked']);
    }
    const mine = await api<any>(w.app, 'GET', '/v1/athletes/me/consents', { token: w.athleteToken });
    expect(mine.status).toBe(200);
    const states = Object.fromEntries((mine.body.consents ?? mine.body.items ?? mine.body).map((c: any) => [c.kind, c.state]));
    expect(states).toEqual(Object.fromEntries(KINDS.map((k) => [k, 'revoked'])));
  });

  it('(a) toda rota de saúde do manifesto recusa com 403 CONSENT_REQUIRED; a rota 96 com 403 FEATURE_DISABLED', async () => {
    const wrong: string[] = [];
    for (const [key, make] of Object.entries(healthRoutes)) {
      const r = await send(make(w));
      const got = code(r);
      if (got[0] !== 403 || got[1] !== 'CONSENT_REQUIRED') wrong.push(`${key}: ${got.join(' ')}`);
    }
    expect(wrong).toEqual([]);
    const bf = await api<any>(w.app, 'POST', '/v1/athletes/me/body-fat', { token: w.athleteToken, body: {} });
    expect(code(bf)).toEqual([403, 'FEATURE_DISABLED']);
  });

  it('(b) sessão, séries e resultado de WOD continuam; o treinador lê a sessão e as séries', async () => {
    // WOD novo, publicado pelo treinador: o WOD publicado do seed já tem um resultado do aluno.
    const wod = await api<any>(w.app, 'POST', '/v1/wods', {
      token: w.coachToken,
      body: {
        title: 'WOD sem autorizações', format: 'for_time', formatParams: { minutes: null, rounds: null, step: null, everyMin: null, times: null }, timeCapSec: null,
        modality: 'solo', pairSplit: null, cohortId: null, notes: null,
        blocks: [{ title: null, description: null, movements: [{ exerciseId: w.A.ids.exerciseFreeId, reps: 10, durationSec: null, distanceM: null, calories: null, rxText: null, scaledExerciseId: null, scaledText: null }] }],
      },
    });
    expect(wod.status, wod.text).toBe(201);
    const pub = await api<any>(w.app, 'POST', `/v1/wods/${wod.body.id}/publish`, { token: w.coachToken, body: {}, headers: { 'idempotency-key': randomUUID() } });
    expect(pub.status, pub.text).toBe(200);

    const sessionId = randomUUID();
    const setId = randomUUID();
    const r = await sync([
      op('session', { weekVersionId: w.A.ids.weekVersionId, dayIndex: 1, deviceId: randomUUID(), startedAt: '2026-11-02T10:00:00.000Z', finishedAt: null, effortRpe: 7, note: null }, sessionId),
      op('set', { sessionId, weekItemId: w.A.ids.weekItemId, exerciseId: w.A.ids.exerciseId, setNo: 1, loadKg: 60, reps: 8, rpe: 7, done: true, performedAt: '2026-11-02T10:20:00.000Z' }, setId),
      op('wod_result', { wodId: wod.body.id, scale: 'rx', resultKind: 'time', timeMs: 600_000, rounds: null, extraReps: null, loadKg: null, performedAt: '2026-11-02T11:00:00.000Z' }),
    ]);
    expect(r.status, r.text).toBe(200);
    expect(r.body.results.map((x: any) => [x.result, x.code ?? null])).toEqual([['applied', null], ['applied', null], ['applied', null]]);

    const list = await api<any>(w.app, 'GET', `/v1/athletes/${w.athleteId}/sessions`, { token: w.coachToken });
    expect(list.status, list.text).toBe(200);
    expect(JSON.stringify(list.body)).toContain(sessionId);
    const one = await api<any>(w.app, 'GET', `/v1/sessions/${sessionId}`, { token: w.coachToken });
    expect(one.status, one.text).toBe(200);
    expect(JSON.stringify(one.body)).toContain(setId);
  });

  it('(d) o treinador recebe CONSENT_REQUIRED ao ler lesão e ao marcar o alerta de dor; a lista de alertas esconde o aluno', async () => {
    const injuries = await api<any>(w.app, 'GET', `/v1/athletes/${w.athleteId}/injuries`, { token: w.coachToken });
    expect(code(injuries)).toEqual([403, 'CONSENT_REQUIRED']);
    const seen = await api<any>(w.app, 'POST', `/v1/pain-alerts/${w.A.ids.painAlertId}/seen`, { token: w.coachToken });
    expect(code(seen)).toEqual([403, 'CONSENT_REQUIRED']);
    // A rota 67 é uma lista (omittingHealthRoutes): sem a autorização o aluno some, sem erro.
    const alerts = await api<any>(w.app, 'GET', '/v1/pain-alerts?unseen=true', { token: w.coachToken });
    expect(alerts.status).toBe(200);
    expect(JSON.stringify(alerts.body)).not.toContain(w.athleteId);
    // eraseData false: os dados continuam guardados, só escondidos.
    const kept = (await w.admin.query('SELECT (SELECT count(*) FROM injuries WHERE athlete_id = $1)::int AS i, (SELECT count(*) FROM pain_alerts WHERE athlete_id = $1)::int AS p', [w.athleteId])).rows[0];
    expect(kept.i).toBeGreaterThan(0);
    expect(kept.p).toBeGreaterThan(0);
  });
});
