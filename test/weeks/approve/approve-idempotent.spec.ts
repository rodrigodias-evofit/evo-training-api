/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-015, critério 11: a mesma Idempotency-Key devolve a mesma resposta e grava uma só auditoria.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../../support/app.js';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, auditCount, draftWeek, freeExercises, newVersion } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approveidem');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

describe('Idempotency-Key', () => {
  it('mesma chave e mesmo corpo: mesma resposta e uma só auditoria', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-06-04', items: [{ exerciseId: ex[0]! }] });
    const h = { 'idempotency-key': randomUUID() };
    const a = await approve(w, versionId, undefined, { headers: h });
    const b = await approve(w, versionId, undefined, { headers: h });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.body).toEqual(a.body);
    expect(await auditCount(w, 'week.approve', versionId)).toBe(1);
  });

  it('sem chave: 422; mesma chave com outro corpo: 422 IDEMPOTENCY_KEY_REUSED; duas aprovações com chaves novas: a segunda dá WEEK_NOT_EDITABLE', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-07-02', items: [{ exerciseId: ex[0]! }] });
    const none = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/approve`, { token: w.A.tokens.coach, body: { confirmedWarnings: [], restrictionConfirmed: true } });
    expect(none.status).toBe(422);
    expect(none.body.error.code).toBe('VALIDATION_FAILED');
    const key = { 'idempotency-key': randomUUID() };
    expect((await approve(w, versionId, { confirmedWarnings: [], restrictionConfirmed: true }, { headers: key })).status).toBe(200);
    const reused = await approve(w, versionId, { confirmedWarnings: [] }, { headers: key });
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const second = await approve(w, versionId);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('WEEK_NOT_EDITABLE');
    expect(await auditCount(w, 'week.approve', versionId)).toBe(1);
  });

  it('rota 57: a mesma chave não cria duas versões', async () => {
    const { versionId, weekId } = await draftWeek(w, { start: '2029-08-06', items: [{ exerciseId: ex[0]! }] });
    await approve(w, versionId);
    const h = { 'idempotency-key': randomUUID() };
    const call = () => api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/new-version`, { token: w.A.tokens.coach, body: {}, headers: h });
    const a = await call();
    const b = await call();
    expect(a.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect((await w.admin.query('SELECT count(*)::int AS n FROM week_versions WHERE week_id = $1', [weekId])).rows[0].n).toBe(2);
    expect((await newVersion(w, versionId)).status).toBe(409);
  });
});
