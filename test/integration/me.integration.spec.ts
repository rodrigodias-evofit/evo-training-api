// Critérios 8 e 9: troca de senha, termos e aceite.
import argon2 from 'argon2';
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { createUser } from '../support/users.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
type Err = { error: { code: string; message: string } };

beforeAll(async () => {
  td = await createTestDatabase('me');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const loginAs = async (email: string, password = TEST_PASSWORD) =>
  (await api<{ token: string }>(app, 'POST', '/v1/auth/login', { body: { email, password, client: 'web' } })).body.token;

describe('GET /v1/me', () => {
  it('devolve usuário, papéis, equipe e termos pendentes', async () => {
    const r = await api<{ user: { email: string; roles: Record<string, boolean> }; roles: Record<string, boolean>; team: { name: string; accentHex: string }; termsPending: unknown[] }>(
      app, 'GET', '/v1/me', { token: A.tokens.athlete });
    expect(r.status).toBe(200);
    expect(r.body.user.email).toBe(A.emails.athlete);
    expect(r.body.roles).toEqual({ admin: false, coach: false, athlete: true });
    expect(r.body.user.roles).toEqual(r.body.roles);
    expect(r.body.team).toEqual({ name: A.name, accentHex: '#1A73E8' });
    expect(r.body.termsPending).toEqual([]); // o seed já aceitou os termos
  });
});

describe('critério 8: POST /v1/me/password', () => {
  it('senha atual errada devolve PASSWORD_INVALID 422; nova com 9 caracteres, PASSWORD_WEAK 422', async () => {
    const email = 'troca-erros@exemplo.test';
    await createUser(admin, A, email);
    const token = await loginAs(email);
    const wrong = await api<Err>(app, 'POST', '/v1/me/password', { token, body: { currentPassword: 'errada-errada', newPassword: 'nova-senha-valida' } });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('PASSWORD_INVALID');
    const weak = await api<Err>(app, 'POST', '/v1/me/password', { token, body: { currentPassword: TEST_PASSWORD, newPassword: '123456789' } });
    expect(weak.status).toBe(422);
    expect(weak.body.error.code).toBe('PASSWORD_WEAK');
    // Senha comum com 10 caracteres ou mais também é fraca (auditoria final, v0.7.0).
    const common = await api<Err>(app, 'POST', '/v1/me/password', { token, body: { currentPassword: TEST_PASSWORD, newPassword: 'qwertyuiop' } });
    expect([common.status, common.body.error.code]).toEqual([422, 'PASSWORD_WEAK']);
    const hash = (await admin.query('SELECT password_hash FROM users WHERE email = $1', [email])).rows[0].password_hash;
    expect(await argon2.verify(hash, TEST_PASSWORD)).toBe(true); // nada mudou
  });

  it('com sucesso troca o hash, revoga as outras sessões, mantém a atual e audita', async () => {
    const email = 'troca-ok@exemplo.test';
    await createUser(admin, A, email);
    const t1 = await loginAs(email);
    const t2 = await loginAs(email);
    const r = await api(app, 'POST', '/v1/me/password', { token: t1, body: { currentPassword: TEST_PASSWORD, newPassword: 'nova-senha-valida' } });
    expect(r.status).toBe(204);
    expect((await api(app, 'GET', '/v1/me', { token: t1 })).status).toBe(200);
    const old = await api<Err>(app, 'GET', '/v1/me', { token: t2 });
    expect(old.status).toBe(401);
    expect(old.body.error.code).toBe('AUTH_SESSION_REVOKED');
    const reasons = await admin.query(`SELECT revoked_reason FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1 AND revoked_at IS NOT NULL`, [email]);
    expect(reasons.rows).toEqual([{ revoked_reason: 'password_change' }]);
    expect(await loginAs(email, 'nova-senha-valida')).toBeTruthy();
    const aud = await admin.query(`SELECT meta FROM audit_log WHERE action = 'auth.password_reset'`);
    expect(aud.rows.at(-1)!.meta).toEqual({ phase: 'changed' });
    const hash = (await admin.query('SELECT password_hash FROM users WHERE email = $1', [email])).rows[0].password_hash;
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });
});

describe('critério 9: termos', () => {
  const email = 'termos@exemplo.test';
  let token: string;
  it('usuário novo tem os dois termos pendentes', async () => {
    await createUser(admin, A, email);
    token = await loginAs(email);
    const me = await api<{ termsPending: unknown[] }>(app, 'GET', '/v1/me', { token });
    expect(me.body.termsPending).toEqual([{ docKind: 'terms', version: 1 }, { docKind: 'privacy', version: 2 }].sort((a, b) => (a.docKind < b.docKind ? 1 : -1)));
    const t = await api<{ documents: Array<{ docKind: string; version: number; bodyPt: string; accepted: boolean; acceptedAt: string | null }> }>(app, 'GET', '/v1/me/terms', { token });
    expect(t.body.documents.map((d) => [d.docKind, d.version, d.accepted, d.acceptedAt])).toEqual([['terms', 1, false, null], ['privacy', 2, false, null]]);
    expect(t.body.documents[0]!.bodyPt).toContain('Termos de uso do Evo-Training');
  });

  it('aceitar a versão vigente grava uma linha, esvazia termsPending e repetir não duplica', async () => {
    for (let i = 0; i < 2; i++) {
      for (const [docKind, version] of [['terms', 1], ['privacy', 2]] as const) {
        expect((await api(app, 'POST', '/v1/me/terms-acceptances', { token, body: { docKind, version } })).status).toBe(204);
      }
    }
    const n = await admin.query(`SELECT count(*)::int AS n FROM terms_acceptances a JOIN users u ON u.id = a.user_id WHERE u.email = $1`, [email]);
    expect(n.rows[0].n).toBe(2);
    const me = await api<{ termsPending: unknown[] }>(app, 'GET', '/v1/me', { token });
    expect(me.body.termsPending).toEqual([]);
    const t = await api<{ documents: Array<{ accepted: boolean; acceptedAt: string }> }>(app, 'GET', '/v1/me/terms', { token });
    expect(t.body.documents.every((d) => d.accepted && typeof d.acceptedAt === 'string')).toBe(true);
  });

  it('versão que não é a vigente devolve 422 VALIDATION_FAILED', async () => {
    const r = await api<Err>(app, 'POST', '/v1/me/terms-acceptances', { token, body: { docKind: 'terms', version: 99 } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('uma versão nova vira pendente de novo', async () => {
    await admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('terms', 2, 'v2', sha256('v2'::bytea))`);
    const me = await api<{ termsPending: unknown[] }>(app, 'GET', '/v1/me', { token });
    expect(me.body.termsPending).toEqual([{ docKind: 'terms', version: 2 }]);
    expect((await api(app, 'POST', '/v1/me/terms-acceptances', { token, body: { docKind: 'terms', version: 1 } })).status).toBe(422);
  });
});
