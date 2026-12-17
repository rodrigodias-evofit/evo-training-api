/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 9 (L-43): revogar `health` com eraseData apaga os alertas de dor na mesma transação; sem eraseData as linhas ficam, escondidas.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsentRevokedRegistry } from '../../src/modules/access/index.js';
import { api } from '../support/app.js';
import { buildTrainingWorld, count, decideHealth, newAthlete, one, op, painData, publishedWeekFor, sessionData, setData, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('trevoke'); });
afterAll(async () => { await w?.close(); });

/** Aluno novo com a autorização, uma sessão, uma série e dois alertas de dor com nota. */
async function student() {
  const a = await newAthlete(w, w.A, { health: true });
  const v = await publishedWeekFor(w, a.id);
  const sessionId = randomUUID();
  expect(await one(w, op('session', sessionData(w.A, { weekVersionId: v.versionId, note: 'anotação da sessão' }), { id: sessionId }), a.token)).toMatchObject({ result: 'applied' });
  await one(w, op('set', setData(w.A, sessionId, { weekItemId: v.itemId }), {}), a.token);
  for (const note of ['dor um', 'dor dois']) expect((await one(w, op('pain_alert', painData(w.A, sessionId, { note })), a.token)).result).toBe('applied');
  return { ...a, sessionId };
}
const alerts = (id: string) => count(w, 'SELECT count(*) AS n FROM pain_alerts WHERE athlete_id = $1', [id]);

describe('o tratador está registrado', () => {
  it('o registro de revogação tem um tratador de `health` do módulo training', () => {
    const reg = w.app.get(ConsentRevokedRegistry) as unknown as { handlers: Array<{ kinds: string[]; constructor: { name: string } }> };
    expect(reg.handlers.some((h) => h.kinds.includes('health') && h.constructor.name === 'PainConsentRevokedHandler')).toBe(true);
  });
});

describe('eraseData: true', () => {
  it('apaga os alertas (e as notas) do aluno, só os dele; a sessão e a série continuam', async () => {
    const a = await student();
    const b = await student();
    expect(await alerts(a.id)).toBe(2);
    const r = await decideHealth(w, a.token, 'revoked', { eraseData: true });
    expect([r.status, r.body.state]).toEqual([200, 'revoked']);
    expect(await alerts(a.id)).toBe(0);
    expect(await count(w, `SELECT count(*) AS n FROM pain_alerts WHERE note IN ('dor um', 'dor dois') AND athlete_id = $1`, [a.id])).toBe(0);
    expect(await alerts(b.id)).toBe(2);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE athlete_id = $1', [a.id])).toBe(1);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE athlete_id = $1', [a.id])).toBe(1);
  });
});

describe('eraseData: false (ou sem o campo)', () => {
  it('as linhas ficam; a rota 67 não as devolve; a rota 66 continua devolvendo a sessão; ao conceder de novo elas voltam', async () => {
    const a = await student();
    const list = async () => (await api<any>(w.app, 'GET', '/v1/pain-alerts?unseen=true&limit=100', { token: w.A.tokens.coach })).body.items.filter((i: any) => i.athleteId === a.id);
    expect(await list()).toHaveLength(2);
    expect((await decideHealth(w, a.token, 'revoked', { eraseData: false })).status).toBe(200);
    expect(await alerts(a.id)).toBe(2);
    expect(await list()).toEqual([]);
    const s = await api<any>(w.app, 'GET', `/v1/sessions/${a.sessionId}`, { token: a.token });
    expect([s.status, s.body.sets.length]).toEqual([200, 1]);
    expect((await api<any>(w.app, 'GET', `/v1/sessions/${a.sessionId}`, { token: w.A.tokens.coach })).status).toBe(200);
    expect((await decideHealth(w, a.token, 'granted')).status).toBe(200);
    expect(await list()).toHaveLength(2);
  });

  it('quem revogou mantendo o guardado pode pedir o apagamento depois: aí as linhas somem', async () => {
    const a = await student();
    await decideHealth(w, a.token, 'revoked');
    expect(await alerts(a.id)).toBe(2);
    expect((await decideHealth(w, a.token, 'revoked', { eraseData: true })).status).toBe(200);
    expect(await alerts(a.id)).toBe(0);
  });
});
