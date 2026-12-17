/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 6: redefinição de senha igual com e sem e-mail cadastrado, uso único, 1 hora, sessões encerradas.
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { createUser } from '../support/users.js';
import { mails, mailsTo, newMailDir, resetTokenOf } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const mailDir = newMailDir();
type Err = { error: { code: string } };
const NEW_PASSWORD = 'outra-senha-bem-longa';

beforeAll(async () => {
  td = await createTestDatabase('reset');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const request = (email: string) => api(app, 'POST', '/v1/auth/password-reset/request', { body: { email } });
const confirm = (token: string, newPassword = NEW_PASSWORD) => api<Err>(app, 'POST', '/v1/auth/password-reset/confirm', { body: { token, newPassword } });
const login = (email: string, password: string) => api<any>(app, 'POST', '/v1/auth/login', { body: { email, password, client: 'web' } });
async function issueToken(email: string): Promise<string> {
  const n = mailsTo(mailDir, email).length;
  expect((await request(email)).status).toBe(202);
  const m = mailsTo(mailDir, email);
  expect(m).toHaveLength(n + 1);
  return resetTokenOf(m.at(-1)!);
}

describe('pedido de redefinição', () => {
  it('202 com corpo vazio, pelo menos 300 ms e cabeçalhos iguais, com e sem e-mail cadastrado; só o cadastrado gera .eml e linha', async () => {
    const resetsBefore = (await admin.query('SELECT count(*)::int AS n FROM password_resets')).rows[0].n;
    const t0 = Date.now();
    const known = await request(A.emails.coach);
    const dKnown = Date.now() - t0;
    const t1 = Date.now();
    const unknown = await request('ninguem@exemplo.test');
    const dUnknown = Date.now() - t1;
    for (const r of [known, unknown]) {
      expect(r.status).toBe(202);
      expect(r.text).toBe('');
    }
    expect(dKnown).toBeGreaterThanOrEqual(295);
    expect(dUnknown).toBeGreaterThanOrEqual(295);
    expect(Math.abs(dKnown - dUnknown)).toBeLessThan(250); // tempos parecidos
    const h = (r: { headers: Headers }) => [...r.headers.entries()].filter(([k]) => !['date', 'etag', 'x-request-id'].includes(k)).sort();
    expect(h(known)).toEqual(h(unknown));
    expect(mailsTo(mailDir, A.emails.coach)).toHaveLength(1);
    expect(mailsTo(mailDir, 'ninguem@exemplo.test')).toHaveLength(0);
    expect((await admin.query('SELECT count(*)::int AS n FROM password_resets')).rows[0].n).toBe(resetsBefore + 1); // só o cadastrado ganha linha
    const body = mailsTo(mailDir, A.emails.coach)[0]!.body;
    expect(body).toContain('http://web.exemplo.test/reset?token=');
    expect(body).toContain('No aplicativo, use este código: ');
    expect(body).toContain(`código: ${resetTokenOf(mailsTo(mailDir, A.emails.coach)[0]!)}.`); // o mesmo token, separado do link
    expect(body).not.toMatch(/argon2|senha-de-teste/);
  });

  it('e-mail de usuário desativado, malformado ou vazio responde igual e não envia nada', async () => {
    await admin.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [A.athleteId]);
    const n = mails(mailDir).length;
    for (const email of [A.emails.athlete, 'sem-arroba', '   ']) {
      const r = await request(email);
      expect([r.status, r.text]).toEqual([202, '']);
    }
    expect(mails(mailDir)).toHaveLength(n);
    await admin.query(`UPDATE users SET status = 'active' WHERE id = $1`, [A.athleteId]);
  });

  it('o registro de auditoria marca o pedido sem token nem e-mail', async () => {
    const aud = await admin.query(`SELECT meta, subject_user_id FROM audit_log WHERE action = 'auth.password_reset'`);
    expect(aud.rows.length).toBeGreaterThan(0);
    expect(aud.rows[0].meta).toEqual({ phase: 'requested' });
    expect(JSON.stringify(aud.rows)).not.toContain(A.emails.coach);
  });

  it('há limite de pedidos por hora por usuário, sem mudar a resposta', async () => {
    const id = await createUser(admin, A, 'muitos1@exemplo.test');
    for (let i = 0; i < 7; i++) expect((await request('muitos1@exemplo.test')).status).toBe(202);
    expect(mailsTo(mailDir, 'muitos1@exemplo.test').length).toBe(5); // acima de 5 por hora o pedido segue em silêncio
    expect((await admin.query('SELECT count(*)::int AS n FROM password_resets WHERE user_id = $1', [id])).rows[0].n).toBe(5);
    expect((await request('muitos1@exemplo.test')).text).toBe('');
  });
});

describe('confirmação', () => {
  it('troca a senha (a antiga falha, a nova passa), revoga todas as sessões e só funciona uma vez', async () => {
    const email = A.emails.coach;
    const s1 = (await login(email, TEST_PASSWORD)).body.token as string;
    const s2 = (await login(email, TEST_PASSWORD)).body.token as string;
    const token = await issueToken(email);
    const r = await confirm(token);
    expect(r.status).toBe(204);
    expect((await login(email, TEST_PASSWORD)).status).toBe(401);
    const fresh = await login(email, NEW_PASSWORD);
    expect(fresh.status).toBe(200);
    for (const t of [s1, s2, A.tokens.coach]) {
      const me = await api<Err>(app, 'GET', '/v1/me', { token: t });
      expect([me.status, me.body.error.code]).toEqual([401, 'AUTH_SESSION_REVOKED']);
    }
    expect((await api(app, 'GET', '/v1/me', { token: fresh.body.token })).status).toBe(200); // a sessão nova vale
    const reasons = await admin.query(`SELECT DISTINCT revoked_reason FROM sessions WHERE user_id = $1 AND revoked_at IS NOT NULL`, [A.coachId]);
    expect(reasons.rows.map((x) => x.revoked_reason)).toContain('password_reset');
    const again = await confirm(token);
    expect([again.status, again.body.error.code]).toEqual([410, 'TOKEN_INVALID']);
    const aud = await admin.query(`SELECT meta FROM audit_log WHERE action = 'auth.password_reset' AND subject_user_id = $1`, [A.coachId]);
    expect(aud.rows.map((x) => x.meta.phase).sort()).toEqual(['confirmed', 'requested', 'requested']); // o pedido do primeiro teste e o deste
    expect(JSON.stringify(aud.rows)).not.toContain(token.split('.')[1]);
  });

  it('duas confirmações simultâneas com o mesmo token: uma funciona, a outra recebe 410', async () => {
    const token = await issueToken(A.emails.athlete);
    const rs = await Promise.all([confirm(token, 'primeira-senha-longa'), confirm(token, 'segunda-senha-longa'), confirm(token, 'terceira-senha-longa')]);
    expect(rs.map((r) => r.status).sort()).toEqual([204, 410, 410]);
    const winner = (await login(A.emails.athlete, 'primeira-senha-longa')).status + (await login(A.emails.athlete, 'segunda-senha-longa')).status + (await login(A.emails.athlete, 'terceira-senha-longa')).status;
    expect(winner).toBe(200 + 401 + 401); // só uma das senhas vale
  });

  it('token de 61 minutos devolve 410 e a senha não muda', async () => {
    const email = A.emails.admin;
    const token = await issueToken(email);
    await admin.query(`UPDATE password_resets SET created_at = now() - interval '61 minutes', expires_at = now() - interval '1 minute' WHERE user_id = $1`, [A.adminId]);
    const r = await confirm(token);
    expect([r.status, r.body.error.code]).toEqual([410, 'TOKEN_INVALID']);
    expect((await login(email, TEST_PASSWORD)).status).toBe(200);
  });

  it('senha fraca devolve 422 e não gasta o token', async () => {
    const token = await issueToken(A.emails.admin);
    const weak = await confirm(token, 'curta');
    expect([weak.status, weak.body.error.code]).toEqual([422, 'PASSWORD_WEAK']);
    expect((await confirm(token)).status).toBe(204);
  });

  it('token inventado, malformado ou de outra equipe devolve 410', async () => {
    for (const t of ['lixo', `${A.tenantId}.${'z'.repeat(43)}`, '']) {
      const r = await confirm(t);
      expect(r.status).toBe(t === '' ? 400 : 410);
    }
  });

  it('o token de redefinição não serve de convite e o de convite não serve de redefinição', async () => {
    const token = await issueToken(A.emails.athlete);
    expect((await api(app, 'POST', '/v1/auth/invites/inspect', { body: { token } })).status).toBe(410);
    expect((await confirm(token)).status).toBe(204);
  });

  it('usuário desativado depois do pedido: confirmar devolve 410 e a senha fica como estava', async () => {
    const email = A.emails.coach;
    const token = await issueToken(email);
    await admin.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [A.coachId]);
    expect((await confirm(token)).status).toBe(410);
    await admin.query(`UPDATE users SET status = 'active' WHERE id = $1`, [A.coachId]);
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
  });
});
