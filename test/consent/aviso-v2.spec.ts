/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Aviso de privacidade versão 2 (migração 202701010033_aviso_v2). O dono decidiu que todos aceitem de novo.
// Prova da troca de 1 para 2 com a migração real, sem texto inserido pelo teste: quem aceitou a versão 1 volta a ter o aviso pendente,
// as autorizações da versão 1 ficam vencidas (CONSENT_REQUIRED) e as linhas da versão 1 continuam guardadas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSENT_KINDS } from '../../src/modules/access/index.js';
import { newToken } from '../../src/platform/crypto/token.js';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { newLinkedAthlete } from './gate-helpers.js';
import { createConsentWorld, type ConsentWorld } from './world.js';

let w: ConsentWorld;
beforeAll(async () => {
  w = await createConsentWorld('avisov2');
});
afterAll(async () => {
  await w?.close();
});

/** Aluno que aceitou tudo na versão 1: termos, aviso e as autorizações (bodyfat recusada, porque a função está desligada). */
async function athleteOnV1(): Promise<{ id: string; token: string }> {
  const id = await newLinkedAthlete(w);
  await w.admin.query(`INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, 'terms', 1), ($1, $2, 'privacy', 1)`, [w.A.tenantId, id]);
  for (const kind of CONSENT_KINDS) await grantConsent(w.admin, w.A.tenantId, id, kind, kind === 'bodyfat' ? 'declined' : 'granted', 1);
  const { token, hash } = newToken(w.A.tenantId);
  await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [w.A.tenantId, id, hash]);
  return { id, token };
}
const rowsV1 = async (id: string) => ({
  consents: (await w.admin.query('SELECT count(*)::int AS n FROM consents WHERE athlete_id = $1 AND text_version = 1', [id])).rows[0].n as number,
  terms: (await w.admin.query('SELECT count(*)::int AS n FROM terms_acceptances WHERE user_id = $1 AND version = 1', [id])).rows[0].n as number,
});

describe('aviso versão 2', () => {
  it('a migração publica a versão 2 do aviso e das seis autorizações; os termos de uso ficam na versão 1', async () => {
    const r = await w.admin.query('SELECT kind, max(version)::int AS v FROM consent_texts GROUP BY kind ORDER BY kind');
    const cur = Object.fromEntries(r.rows.map((x: any) => [x.kind, x.v]));
    expect(cur).toEqual({ album: 2, album_coach: 2, bodyfat: 2, health: 2, health_diary: 2, meal_ai: 2, privacy: 2, terms: 1 });
  });

  it('quem aceitou a versão 1: aviso pendente, autorizações vencidas e CONSENT_REQUIRED até o novo aceite; nada da versão 1 é apagado', async () => {
    const a = await athleteOnV1();
    const before = await rowsV1(a.id);
    expect(before).toEqual({ consents: 6, terms: 2 });

    // o aviso volta a ficar pendente, só ele
    expect((await api<any>(w.app, 'GET', '/v1/me', { token: a.token })).body.termsPending).toEqual([{ docKind: 'privacy', version: 2 }]);

    // as cinco concedidas na versão 1 ficam vencidas; a recusada continua recusada
    const states = (await api<any>(w.app, 'GET', '/v1/athletes/me/consents', { token: a.token })).body.consents;
    expect(states).toHaveLength(6);
    for (const s of states) {
      if (s.kind === 'bodyfat') expect(s).toMatchObject({ state: 'declined', textVersion: 1, currentTextVersion: 2, stale: false });
      else expect(s, s.kind).toMatchObject({ state: 'granted', textVersion: 1, currentTextVersion: 2, stale: true });
    }

    // leitura de dado de saúde pelo treinador: CONSENT_REQUIRED
    const probe = () => api<any>(w.app, 'GET', `/_sonda/saude/${a.id}`, { token: w.coachToken });
    const denied = await probe();
    expect([denied.status, denied.body.error.code]).toEqual([403, 'CONSENT_REQUIRED']);

    // aceitar de novo com a versão 1 não vale: 409 (autorização) e 422 (aviso), nada gravado
    const old = await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token: a.token, body: { kind: 'health', textVersion: 1, decision: 'granted' } });
    expect([old.status, old.body.error.code, old.body.error.details]).toEqual([409, 'CONSENT_TEXT_STALE', [{ currentVersion: 2 }]]);
    expect((await api<any>(w.app, 'POST', '/v1/me/terms-acceptances', { token: a.token, body: { docKind: 'privacy', version: 1 } })).status).toBe(422);

    // novo aceite na versão 2: o aviso sai da lista e a autorização volta a valer
    expect((await api<any>(w.app, 'POST', '/v1/me/terms-acceptances', { token: a.token, body: { docKind: 'privacy', version: 2 } })).status).toBe(204);
    expect((await api<any>(w.app, 'GET', '/v1/me', { token: a.token })).body.termsPending).toEqual([]);
    const ok = await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token: a.token, body: { kind: 'health', textVersion: 2, decision: 'granted' } });
    expect([ok.status, ok.body.state, ok.body.stale, ok.body.textVersion]).toEqual([200, 'granted', false, 2]);
    expect((await probe()).status).toBe(200);

    // as decisões da versão 1 continuam guardadas como prova do aceite anterior
    expect(await rowsV1(a.id)).toEqual(before);
  });
});
