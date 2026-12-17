// Critérios 5 a 7: a sessão revogada falha já na requisição seguinte; o token sozinho não cruza equipes.
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newToken, sha256 } from '../../src/platform/crypto/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { createUser } from '../support/users.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
type Err = { error: { code: string } };

beforeAll(async () => {
  td = await createTestDatabase('sess');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const newLogin = async (email: string) => {
  const r = await api<{ token: string }>(app, 'POST', '/v1/auth/login', { body: { email, password: TEST_PASSWORD, client: 'mobile' } });
  expect(r.status).toBe(200);
  return r.body.token;
};
const sessions = (token: string) => api<Array<{ id: string; current: boolean; client: string }>>(app, 'GET', '/v1/me/sessions', { token });
const hashOf = (token: string) => sha256(token.slice(37));

describe('critério 5: token de outra equipe', () => {
  it('o token da equipe A com o tenantId da equipe B devolve 401 e nenhuma linha de B é lida', async () => {
    const forged = `${B.tenantId}.${A.tokens.admin.slice(37)}`;
    const r = await api<Err>(app, 'GET', '/v1/me', { token: forged });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('AUTH_REQUIRED');
    expect(r.text).not.toContain(B.name);
    expect((await api(app, 'GET', '/v1/me', { token: `${A.tenantId}.${B.tokens.admin.slice(37)}` })).status).toBe(401);
    expect((await api(app, 'GET', '/v1/me', { token: newToken(A.tenantId).token })).status).toBe(401);
  });
});

describe('critério 6: revogação vale na requisição seguinte', () => {
  it('logout revoga: AUTH_SESSION_REVOKED na seguinte, com auditoria', async () => {
    const token = await newLogin(A.emails.coach);
    expect((await api(app, 'GET', '/v1/me', { token })).status).toBe(200);
    expect((await api(app, 'POST', '/v1/auth/logout', { token })).status).toBe(204);
    const r = await api<Err>(app, 'GET', '/v1/me', { token });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('AUTH_SESSION_REVOKED');
    const row = await admin.query(`SELECT id, revoked_reason FROM sessions WHERE token_hash = $1`, [hashOf(token)]);
    expect(row.rows[0].revoked_reason).toBe('logout');
    const aud = await admin.query(`SELECT 1 FROM audit_log WHERE action = 'auth.logout' AND meta->>'sessionId' = $1`, [row.rows[0].id]);
    expect(aud.rowCount).toBe(1);
  });

  it('DELETE /v1/me/sessions/:id revoga a sessão escolhida; a atual segue', async () => {
    const email = 'duas-sessoes@exemplo.test';
    await createUser(admin, A, email);
    const t1 = await newLogin(email);
    const t2 = await newLogin(email);
    const list = (await sessions(t1)).body;
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    const other = list.find((s) => !s.current)!;
    expect((await api(app, 'DELETE', `/v1/me/sessions/${other.id}`, { token: t1 })).status).toBe(204);
    const r2 = await api<Err>(app, 'GET', '/v1/me', { token: t2 });
    expect(r2.status).toBe(401);
    expect(r2.body.error.code).toBe('AUTH_SESSION_REVOKED');
    expect((await api(app, 'GET', '/v1/me', { token: t1 })).status).toBe(200);
  });

  it('DELETE /v1/me/sessions revoga todas menos a atual', async () => {
    const email = 'varios-aparelhos@exemplo.test';
    await createUser(admin, A, email);
    const [t1, t2, t3] = [await newLogin(email), await newLogin(email), await newLogin(email)];
    expect((await api(app, 'DELETE', '/v1/me/sessions', { token: t2 })).status).toBe(204);
    expect((await api(app, 'GET', '/v1/me', { token: t2 })).status).toBe(200);
    for (const t of [t1, t3]) {
      const r = await api<Err>(app, 'GET', '/v1/me', { token: t });
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('AUTH_SESSION_REVOKED');
    }
    expect((await sessions(t2)).body).toHaveLength(1);
  });

  it('desativar o usuário devolve AUTH_REQUIRED na seguinte', async () => {
    const email = 'vai-desativar@exemplo.test';
    await createUser(admin, A, email);
    const token = await newLogin(email);
    await admin.query(`UPDATE users SET status = 'disabled' WHERE email = $1`, [email]);
    const r = await api<Err>(app, 'GET', '/v1/me', { token });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('AUTH_REQUIRED');
  });

  it('sessão sem uso há 31 dias devolve 401; há 29 dias ainda vale', async () => {
    const email = 'inativa-31@exemplo.test';
    await createUser(admin, A, email);
    const token = await newLogin(email);
    await admin.query(`UPDATE sessions SET last_used_at = now() - interval '29 days' WHERE token_hash = $1`, [hashOf(token)]);
    expect((await api(app, 'GET', '/v1/me', { token })).status).toBe(200);
    await admin.query(`UPDATE sessions SET last_used_at = now() - interval '31 days' WHERE token_hash = $1`, [hashOf(token)]);
    const r = await api<Err>(app, 'GET', '/v1/me', { token });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('AUTH_REQUIRED');
  });

  it('sessão vencida (expires_at no passado) devolve 401', async () => {
    const email = 'vencida@exemplo.test';
    await createUser(admin, A, email);
    const token = await newLogin(email);
    await admin.query(`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1`, [hashOf(token)]);
    expect((await api(app, 'GET', '/v1/me', { token })).status).toBe(401);
  });
});

describe('critério 7: sessão de outro usuário ou de outra equipe', () => {
  it('devolve 404 e não revoga nada', async () => {
    const mine = A.tokens.athlete;
    const targets = [A.sessionIds.coach, B.sessionIds.athlete]; // mesma equipe e outra equipe
    for (const id of targets) {
      const r = await api<Err>(app, 'DELETE', `/v1/me/sessions/${id}`, { token: mine });
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe('NOT_FOUND');
    }
    const rows = await admin.query(`SELECT revoked_at FROM sessions WHERE id = ANY($1::uuid[])`, [targets]);
    expect(rows.rows.every((x) => x.revoked_at === null)).toBe(true);
    expect((await api(app, 'GET', '/v1/me', { token: A.tokens.coach })).status).toBe(200);
    expect((await api(app, 'GET', '/v1/me', { token: B.tokens.athlete })).status).toBe(200);
  });
});
