/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-010, critério 3: texto substituído não autoriza em leitura, escrita, tarefa do sistema nem fila.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsentService } from '../../src/modules/access/index.js';
import { ConsentRequiredError } from '../../src/platform/errors/index.js';
import { api } from '../support/app.js';
import { actorOf, asActor, auditRows, gateOf, grant, inTx, newLinkedAthlete } from './gate-helpers.js';
import { createConsentWorld, type ConsentWorld } from './world.js';

let w: ConsentWorld;
beforeAll(async () => {
  w = await createConsentWorld('cstale');
});
afterAll(async () => {
  await w?.close();
});

describe('texto vencido', () => {
  it('a concessão da versão 2 vira stale com a versão 3 e nada a faz valer, até o novo aceite', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'health');
    const probe = () => api<any>(w.app, 'GET', `/_sonda/saude/${a}`, { token: w.coachToken });
    const me = actorOf(a, { athlete: true });
    const svc = w.app.get(ConsentService);
    const inCtx = <T>(fn: () => Promise<T>) => asActor(w, w.A.tenantId, me, () => inTx(w, fn));
    expect((await probe()).status).toBe(200);
    expect(await inCtx(() => svc.missing(a, ['health']))).toEqual([]);

    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health', 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);

    const states = await inCtx(() => svc.states(a));
    expect(states[0]).toMatchObject({ kind: 'health', state: 'granted', textVersion: 2, currentTextVersion: 3, stale: true });
    // leitura
    const r = await probe();
    expect([r.status, r.body.error.code]).toEqual([403, 'CONSENT_REQUIRED']);
    // escrita do aluno, tarefa do sistema e fila
    await expect(inCtx(() => gateOf(w).assertOwnConsent(me, 'health'))).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(await inCtx(() => gateOf(w).forSystem(a, ['health'], 'health.read'))).toBeNull();
    expect(await inCtx(() => svc.missing(a, ['health']))).toEqual(['health']);

    // a rota 28 mostra stale
    const sum = await api<any>(w.app, 'GET', `/v1/athletes/${a}`, { token: w.coachToken });
    expect(sum.body.consents[0]).toEqual({ kind: 'health', state: 'granted', stale: true });

    // POST com a versão velha: 409 com a versão vigente e nada gravado
    const before = (await w.admin.query('SELECT count(*)::int AS n FROM consents WHERE athlete_id = $1', [a])).rows[0].n;
    const { newToken } = await import('../../src/platform/crypto/token.js');
    const { token, hash } = newToken(w.A.tenantId);
    await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [w.A.tenantId, a, hash]);
    const stale = await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token, body: { kind: 'health', textVersion: 2, decision: 'granted' } });
    expect([stale.status, stale.body.error.code, stale.body.error.details]).toEqual([409, 'CONSENT_TEXT_STALE', [{ currentVersion: 3 }]]);
    expect((await w.admin.query('SELECT count(*)::int AS n FROM consents WHERE athlete_id = $1', [a])).rows[0].n).toBe(before);
    expect(await auditRows(w, a, 'consent.grant')).toHaveLength(0);

    // revogar um texto vencido é permitido (a partir de granted, vigente ou não) e fecha de vez
    // novo aceite com a versão 3: tudo volta a autorizar
    const ok = await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token, body: { kind: 'health', textVersion: 3, decision: 'granted' } });
    expect([ok.status, ok.body.state, ok.body.stale, ok.body.textVersion]).toEqual([200, 'granted', false, 3]);
    expect((await probe()).status).toBe(200);
    await expect(inCtx(() => gateOf(w).assertOwnConsent(me, 'health'))).resolves.toBeUndefined();
    expect(await inCtx(() => gateOf(w).forSystem(a, ['health'], 'health.read'))).toMatchObject({ kind: 'system' });
    expect(await inCtx(() => svc.missing(a, ['health']))).toEqual([]);
  });
  it('revogar com o texto vencido grava revoked na versão vigente', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'album');
    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('album', 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);
    const { newToken } = await import('../../src/platform/crypto/token.js');
    const { token, hash } = newToken(w.A.tenantId);
    await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [w.A.tenantId, a, hash]);
    const r = await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token, body: { kind: 'album', textVersion: 3, decision: 'revoked' } });
    expect([r.status, r.body.state, r.body.textVersion]).toEqual([200, 'revoked', 3]);
  });
});
