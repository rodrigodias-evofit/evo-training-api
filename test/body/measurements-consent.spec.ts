/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-025, critérios 4, 5, 6, 9 e 12: (f) para gravar e ler medida, leitura do treinador com (a) e (f), revogação com apagar e isolamento.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantConsent } from '../support/seed-full.js';
import { newAthlete } from '../training/harness.js';
import { buildBodyWorld, consentErr, count, decide, listMeasurements, measOp, syncBatch, type BodyWorld } from './support.js';

let w: BodyWorld;
beforeAll(async () => { w = await buildBodyWorld('meas_consent'); }, 120_000);
afterAll(async () => { await w?.close(); });

const rows = (athleteId: string) => count(w, 'SELECT count(*) AS n FROM body_measurements WHERE athlete_id = $1', [athleteId]);
const healthReads = (athleteId: string) =>
  count(w, `SELECT count(*) AS n FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1 AND meta->>'reason' = 'measurement.list'`, [athleteId]);

describe('sem (f) não grava (critério 4)', () => {
  it('nunca decidiu, recusou ou revogou: rejected CONSENT_REQUIRED e nenhuma linha nova', async () => {
    const never = await newAthlete(w as any, w.A);
    const declined = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, declined.id, 'health_diary', 'declined');
    const revoked = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, revoked.id, 'health_diary');
    await grantConsent(w.admin, w.A.tenantId, revoked.id, 'health_diary', 'revoked');
    for (const a of [never, declined, revoked]) {
      expect((await syncBatch(w, [measOp(randomUUID(), {})], a.token)).body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED', action: 'retry_after_consent' });
      expect(await rows(a.id)).toBe(0);
      expect(consentErr(await listMeasurements(w, a.token))).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    }
  });

  it('apagar continua permitido sem (f)', async () => {
    const a = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    const id = randomUUID();
    expect((await syncBatch(w, [measOp(id, {})], a.token)).body.results[0].result).toBe('applied');
    expect((await decide(w, a.token, 'health_diary', 'revoked', { eraseData: false })).status).toBe(200);
    expect(await rows(a.id)).toBe(1);
    expect((await syncBatch(w, [measOp(id, null, { rev: 2, deleted: true })], a.token)).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    expect(await rows(a.id)).toBe(0);
  });
});

describe('leitura pelo treinador (critério 5)', () => {
  it('matriz de (a) e (f): CONSENT_REQUIRED lista o que falta; com as duas lê e grava access.health_read do aluno', async () => {
    const a = await newAthlete(w as any, w.A);
    const coach = (id = a.id) => listMeasurements(w, w.A.tokens.coach, id);
    expect(consentErr(await coach())).toEqual([403, 'CONSENT_REQUIRED', ['health', 'health_diary']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health');
    expect(consentErr(await coach())).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health', 'revoked');
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    expect(consentErr(await coach())).toEqual([403, 'CONSENT_REQUIRED', ['health']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health');
    const id = randomUUID();
    await syncBatch(w, [measOp(id, { weightKg: 81.2 })], a.token);
    const before = await healthReads(a.id);
    const r = await coach();
    expect([r.status, r.body.items.map((m: any) => [m.id, m.weightKg])]).toEqual([200, [[id, 81.2]]]);
    expect(await healthReads(a.id)).toBe(before + 1);
    const audit = (await w.admin.query(
      `SELECT actor_user_id, subject_user_id, meta FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1 ORDER BY occurred_at DESC, id DESC LIMIT 1`, [a.id],
    )).rows[0];
    expect([audit.actor_user_id, audit.subject_user_id]).toEqual([w.A.coachId, a.id]);
    expect(JSON.stringify(audit.meta)).not.toContain('81.2');

    // revogar (a) ou (f) vale na próxima chamada
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary', 'revoked');
    expect(consentErr(await coach())).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    expect((await coach()).status).toBe(200);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health', 'revoked');
    expect(consentErr(await coach())).toEqual([403, 'CONSENT_REQUIRED', ['health']]);
  });

  it('sem vínculo ou com vínculo encerrado: 403 FORBIDDEN (o gate decide, L-112); administrador: 403; aluno lendo outro aluno: 403; "me" do treinador: 404', async () => {
    const unlinked = await newAthlete(w as any, w.A, { link: false });
    const ended = await newAthlete(w as any, w.A);
    for (const x of [unlinked, ended]) {
      await grantConsent(w.admin, w.A.tenantId, x.id, 'health');
      await grantConsent(w.admin, w.A.tenantId, x.id, 'health_diary');
    }
    await w.admin.query('UPDATE athlete_links SET ended_at = now() WHERE athlete_id = $1', [ended.id]);
    const code = (r: any) => [r.status, r.body?.error?.code];
    expect(code(await listMeasurements(w, w.A.tokens.coach, unlinked.id))).toEqual([403, 'FORBIDDEN']);
    expect(code(await listMeasurements(w, w.A.tokens.coach, ended.id))).toEqual([403, 'FORBIDDEN']);
    expect(code(await listMeasurements(w, w.A.tokens.admin, ended.id))).toEqual([403, 'FORBIDDEN']);
    expect(code(await listMeasurements(w, w.A.tokens.athlete, ended.id))).toEqual([403, 'FORBIDDEN']);
    expect(code(await listMeasurements(w, w.A.tokens.coach, 'me'))).toEqual([404, 'NOT_FOUND']);
    expect(code(await listMeasurements(w, w.A.tokens.coach, 'nao-e-uuid'))).toEqual([404, 'NOT_FOUND']);
    expect(code(await listMeasurements(w, w.A.tokens.coach, randomUUID()))).toEqual([404, 'NOT_FOUND']);
  });
});

describe('leitura pelo próprio aluno (critério 6)', () => {
  it('com (f) lê; com (f) revogada a rota 92 responde CONSENT_REQUIRED; concedida de novo, lê', async () => {
    const a = await newAthlete(w as any, w.A);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    await syncBatch(w, [measOp(randomUUID(), {})], a.token);
    expect((await listMeasurements(w, a.token)).body.items).toHaveLength(1);
    expect((await listMeasurements(w, a.token, a.id)).body.items).toHaveLength(1); // o próprio id vale como "me"
    expect((await decide(w, a.token, 'health_diary', 'revoked')).status).toBe(200);
    expect(consentErr(await listMeasurements(w, a.token))).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    expect((await listMeasurements(w, a.token)).body.items).toHaveLength(1);
  });
});

describe('revogação com apagar (critério 9)', () => {
  it('eraseData false: nada muda e a escrita nova é recusada; eraseData true: apaga todas as medidas do aluno e só as dele', async () => {
    const a = await newAthlete(w as any, w.A);
    const other = await newAthlete(w as any, w.A);
    for (const x of [a, other]) await grantConsent(w.admin, w.A.tenantId, x.id, 'health_diary');
    await syncBatch(w, [measOp(randomUUID(), {}), measOp(randomUUID(), { measuredOn: '2026-11-09' }), measOp(randomUUID(), { measuredOn: '2026-11-10' })], a.token);
    await syncBatch(w, [measOp(randomUUID(), {})], other.token);
    const teamBefore = await count(w, 'SELECT count(*) AS n FROM body_measurements');

    expect((await decide(w, a.token, 'health_diary', 'revoked', { eraseData: false })).status).toBe(200);
    expect(await rows(a.id)).toBe(3);
    expect((await syncBatch(w, [measOp(randomUUID(), {})], a.token)).body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });
    expect(await rows(a.id)).toBe(3);

    await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
    expect((await decide(w, a.token, 'health_diary', 'revoked', { eraseData: true })).status).toBe(200);
    expect(await rows(a.id)).toBe(0);
    expect(await rows(other.id)).toBe(1);
    expect(await count(w, 'SELECT count(*) AS n FROM body_measurements')).toBe(teamBefore - 3);
    expect(await rows(w.B.athleteId)).toBe(1);
  });
});

describe('isolamento (critério 12)', () => {
  it('usuário da equipe B recebe 404 na rota 92 para o aluno da A e vê só as linhas da B', async () => {
    await grantConsent(w.admin, w.B.tenantId, w.B.athleteId, 'health');
    for (const token of [w.B.tokens.coach, w.B.tokens.athlete]) {
      const r = await listMeasurements(w, token, w.A.athleteId);
      expect([r.status, r.body?.error?.code]).toEqual([404, 'NOT_FOUND']);
    }
    const own = await listMeasurements(w, w.B.tokens.athlete);
    expect(own.status).toBe(200);
    expect(own.body.items.map((m: any) => m.id)).toEqual([w.B.ids.measurementId]);
    const coachB = await listMeasurements(w, w.B.tokens.coach, w.B.athleteId);
    expect(coachB.body.items.map((m: any) => m.id)).toEqual([w.B.ids.measurementId]);
  });
});
