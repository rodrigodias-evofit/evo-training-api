/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 11: madeOnSupersededVersion. A sessão feita numa versão que foi republicada depois continua valendo.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { buildTrainingWorld, newAthlete, one, op, publishedWeekFor, sessionData, setData, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('superseded'); });
afterAll(async () => { await w?.close(); });

const flagIn = async (token: string, id: string) => {
  const list = await api<any>(w.app, 'GET', '/v1/athletes/me/sessions', { token });
  const detail = await api<any>(w.app, 'GET', `/v1/sessions/${id}`, { token });
  return [list.body.items.find((i: any) => i.id === id)?.madeOnSupersededVersion, detail.body.madeOnSupersededVersion];
};

/** Republica: a versão 1 vira arquivada e a versão 2 (mesma semana) fica publicada. */
async function republish(weekId: string, v1: string): Promise<string> {
  await w.admin.query(`UPDATE week_versions SET state = 'archived' WHERE id = $1`, [v1]);
  return (await w.admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 2, 'published', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $4, now(), now()) RETURNING id`,
    [w.A.tenantId, weekId, w.A.coachId, w.A.adminId],
  )).rows[0].id as string;
}

describe('madeOnSupersededVersion', () => {
  it('falso na versão publicada; depois da republicação, verdadeiro para a sessão feita na versão 1 e falso para a feita na versão 2', async () => {
    const a = await newAthlete(w);
    const v1 = await publishedWeekFor(w, a.id);
    const s1 = randomUUID();
    expect(await one(w, op('session', sessionData(w.A, { weekVersionId: v1.versionId }), { id: s1 }), a.token)).toMatchObject({ result: 'applied' });
    expect(await flagIn(a.token, s1)).toEqual([false, false]);

    const v2 = await republish(v1.weekId, v1.versionId);
    expect(await flagIn(a.token, s1)).toEqual([true, true]);

    const s2 = randomUUID();
    const r = await one(w, op('session', sessionData(w.A, { weekVersionId: v2 }), { id: s2 }), a.token);
    expect(r.supersededVersion).toBeUndefined();
    expect(await flagIn(a.token, s2)).toEqual([false, false]);
    expect(await flagIn(a.token, s1)).toEqual([true, true]); // a flag é comparada com a versão PUBLICADA, não com a do aluno
    // o treinador vê a mesma coisa
    const viaCoach = await api<any>(w.app, 'GET', `/v1/athletes/${a.id}/sessions`, { token: w.A.tokens.coach });
    expect(Object.fromEntries(viaCoach.body.items.map((i: any) => [i.id, i.madeOnSupersededVersion]))).toEqual({ [s1]: true, [s2]: false });
  });

  it('sem nenhuma versão publicada da semana, a flag é falsa', async () => {
    const a = await newAthlete(w);
    const v1 = await publishedWeekFor(w, a.id, w.A, '2026-09-07');
    const s = randomUUID();
    await one(w, op('session', sessionData(w.A, { weekVersionId: v1.versionId }), { id: s }), a.token);
    await w.admin.query(`UPDATE week_versions SET state = 'archived' WHERE id = $1`, [v1.versionId]);
    expect(await flagIn(a.token, s)).toEqual([false, false]);
  });
});

describe('sincronização de sessão numa versão substituída (rota 64)', () => {
  it('o aluno que treinou na versão 1 sem internet envia depois da republicação: applied com supersededVersion true; reenvio é duplicate com a mesma marca', async () => {
    const a = await newAthlete(w);
    const v1 = await publishedWeekFor(w, a.id);
    await republish(v1.weekId, v1.versionId);
    const id = randomUUID();
    const first = await one(w, op('session', sessionData(w.A, { weekVersionId: v1.versionId }), { id }), a.token);
    expect(first).toMatchObject({ result: 'applied', supersededVersion: true, action: 'remove' });
    expect(await one(w, op('session', sessionData(w.A, { weekVersionId: v1.versionId }), { id }), a.token)).toMatchObject({ result: 'duplicate', supersededVersion: true });
    // as séries da sessão também entram, e o item da versão arquivada continua valendo
    expect((await one(w, op('set', setData(w.A, id, { weekItemId: v1.itemId }), {}), a.token)).result).toBe('applied');
    expect((await api<any>(w.app, 'GET', `/v1/sessions/${id}`, { token: a.token })).body.sets).toHaveLength(1);
  });
});
