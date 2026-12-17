/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critérios 7 e 8: LAST_ADMIN, ROLE_INVALID, desativar derruba a sessão, papel vale na requisição seguinte, isolamento entre equipes.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { createAdminWithSession, createUser } from '../support/users.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
type Err = { error: { code: string } };

beforeAll(async () => {
  td = await createTestDatabase('lastadm');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  // O cenário traz um usuário administrador e treinador por equipe; aqui o administrador do cenário é o único.
  await admin.query('UPDATE users SET is_admin = false WHERE id IN ($1, $2)', [A.ids.adminCoachId, B.ids.adminCoachId]);
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const patch = (token: string, userId: string, body: unknown) => api<any>(app, 'PATCH', `/v1/team/users/${userId}`, { token, body });
const activeAdmins = async (tenantId: string) =>
  (await admin.query(`SELECT count(*)::int AS n FROM users WHERE tenant_id = $1 AND is_admin AND status = 'active'`, [tenantId])).rows[0].n as number;

describe('critério 7: LAST_ADMIN', () => {
  it('com um administrador ativo, desativar ou tirar o papel dele devolve 409 e nada muda', async () => {
    const off = await patch(A.tokens.admin, A.adminId, { status: 'disabled' });
    expect([off.status, off.body.error.code]).toEqual([409, 'LAST_ADMIN']);
    await admin.query('UPDATE users SET is_coach = true WHERE id = $1', [A.adminId]);
    const role = await patch(A.tokens.admin, A.adminId, { roles: { admin: false } });
    expect([role.status, role.body.error.code]).toEqual([409, 'LAST_ADMIN']);
    expect(await activeAdmins(A.tenantId)).toBe(1);
    expect((await admin.query('SELECT is_admin, status FROM users WHERE id = $1', [A.adminId])).rows[0]).toEqual({ is_admin: true, status: 'active' });
    expect((await admin.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NOT NULL`, [A.adminId])).rows[0].n).toBe(0);
    await admin.query('UPDATE users SET is_coach = false WHERE id = $1', [A.adminId]);
  });

  it('com dois administradores, desativar um funciona; o outro vira o último', async () => {
    const second = await createAdminWithSession(admin, A, 'adm2@exemplo.test');
    const ok = await patch(A.tokens.admin, second.id, { status: 'disabled' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('disabled');
    expect(await activeAdmins(A.tenantId)).toBe(1);
    const last = await patch(A.tokens.admin, A.adminId, { status: 'disabled' });
    expect(last.body.error.code).toBe('LAST_ADMIN');
  });

  it('dois administradores que se rebaixam ao mesmo tempo nunca deixam a equipe sem administrador', async () => {
    const x = await createAdminWithSession(admin, B, 'adm-x@exemplo.test'); // com o do cenário, são dois
    const seen: number[] = [];
    for (let round = 0; round < 12; round++) {
      await admin.query(`UPDATE users SET is_admin = true, is_coach = true, status = 'active' WHERE id IN ($1, $2)`, [B.adminId, x.id]);
      const [r1, r2] = await Promise.all([
        patch(B.tokens.admin, x.id, { roles: { admin: false } }),
        patch(x.token, B.adminId, { roles: { admin: false } }),
      ]);
      seen.push(r1.status, r2.status);
      expect(await activeAdmins(B.tenantId), `rodada ${round}: ${r1.status}/${r2.status}`).toBe(1);
      for (const r of [r1, r2]) expect([200, 403, 409]).toContain(r.status);
    }
    expect(seen).toContain(409);
  });

  it('o mesmo com desativação simultânea: sobra ao menos um ativo', async () => {
    const y = await createAdminWithSession(admin, B, 'adm-y@exemplo.test');
    for (let round = 0; round < 8; round++) {
      await admin.query(`UPDATE users SET is_admin = true, status = 'active' WHERE id IN ($1, $2)`, [B.adminId, y.id]);
      await admin.query(`UPDATE sessions SET revoked_at = NULL, revoked_reason = NULL WHERE user_id IN ($1, $2)`, [B.adminId, y.id]);
      await Promise.all([patch(B.tokens.admin, y.id, { status: 'disabled' }), patch(y.token, B.adminId, { status: 'disabled' })]);
      expect(await activeAdmins(B.tenantId), `rodada ${round}`).toBeGreaterThanOrEqual(1);
    }
    // devolve o cenário da equipe B para os testes seguintes
    await admin.query(`UPDATE users SET is_admin = true, status = 'active' WHERE id = $1`, [B.adminId]);
    await admin.query(`UPDATE sessions SET revoked_at = NULL, revoked_reason = NULL WHERE user_id = $1`, [B.adminId]);
  });
});

describe('desativar e mudar papel valem na requisição seguinte', () => {
  it('desativar revoga as sessões do alvo (a seguinte dá 401) e grava user.disable; reativar também grava', async () => {
    const coach = A.tokens.coach;
    expect((await api(app, 'GET', '/v1/me', { token: coach })).status).toBe(200);
    expect((await patch(A.tokens.admin, A.coachId, { status: 'disabled' })).status).toBe(200);
    expect((await api<Err>(app, 'GET', '/v1/me', { token: coach })).status).toBe(401);
    expect((await admin.query(`SELECT revoked_reason FROM sessions WHERE user_id = $1`, [A.coachId])).rows.every((x) => x.revoked_reason === 'disabled')).toBe(true);
    expect((await api(app, 'POST', '/v1/auth/login', { body: { email: A.emails.coach, password: TEST_PASSWORD, client: 'web' } })).status).toBe(401);
    expect((await patch(A.tokens.admin, A.coachId, { status: 'active' })).status).toBe(200);
    expect((await api(app, 'POST', '/v1/auth/login', { body: { email: A.emails.coach, password: TEST_PASSWORD, client: 'web' } })).status).toBe(200);
    const aud = await admin.query(`SELECT meta FROM audit_log WHERE action = 'user.disable' AND subject_user_id = $1 ORDER BY occurred_at`, [A.coachId]);
    expect(aud.rows.map((x) => x.meta)).toEqual([{ to: 'disabled' }, { to: 'active' }]);
  });

  it('promover treinador a administrador vale já na requisição seguinte; rebaixar também; ambos auditados', async () => {
    const t = (await api<any>(app, 'POST', '/v1/auth/login', { body: { email: A.emails.coach, password: TEST_PASSWORD, client: 'web' } })).body.token as string;
    expect((await api(app, 'GET', '/v1/team/users', { token: t })).status).toBe(403);
    expect((await patch(A.tokens.admin, A.coachId, { roles: { admin: true } })).status).toBe(200);
    expect((await api(app, 'GET', '/v1/team/users', { token: t })).status).toBe(200);
    expect((await patch(A.tokens.admin, A.coachId, { roles: { admin: false } })).status).toBe(200);
    expect((await api(app, 'GET', '/v1/team/users', { token: t })).status).toBe(403);
    const aud = await admin.query(`SELECT meta FROM audit_log WHERE action = 'user.role_change' AND subject_user_id = $1 ORDER BY occurred_at`, [A.coachId]);
    expect(aud.rows.map((x) => x.meta)).toEqual([
      { isAdmin: true, isCoach: true, prevIsAdmin: false, prevIsCoach: true },
      { isAdmin: false, isCoach: true, prevIsAdmin: true, prevIsCoach: true },
    ]);
  });
});

describe('critério 8: ROLE_INVALID', () => {
  it('tornar administrador um aluno, ou deixar usuário sem papel: 422', async () => {
    const a = await patch(A.tokens.admin, A.athleteId, { roles: { admin: true } });
    expect([a.status, a.body.error.code]).toEqual([422, 'ROLE_INVALID']);
    const b = await patch(A.tokens.admin, A.athleteId, { roles: { coach: true } });
    expect([b.status, b.body.error.code]).toEqual([422, 'ROLE_INVALID']);
    const c = await patch(A.tokens.admin, A.coachId, { roles: { coach: false } });
    expect([c.status, c.body.error.code]).toEqual([422, 'ROLE_INVALID']);
    expect((await admin.query('SELECT is_admin, is_coach, is_athlete FROM users WHERE id = $1', [A.athleteId])).rows[0]).toEqual({ is_admin: false, is_coach: false, is_athlete: true });
  });

  it('aluno pode ser desativado e reativado (só o papel é fixo)', async () => {
    expect((await patch(A.tokens.admin, A.athleteId, { status: 'disabled' })).status).toBe(200);
    expect((await patch(A.tokens.admin, A.athleteId, { status: 'active' })).status).toBe(200);
  });

  it('corpo vazio dá 400', async () => {
    expect((await patch(A.tokens.admin, A.coachId, {})).status).toBe(400);
  });
});

describe('equipe B não lê nem altera usuário da equipe A', () => {
  it('PATCH de usuário da A pela B devolve 404 e não muda nada', async () => {
    const before = (await admin.query('SELECT status, is_admin, is_coach FROM users WHERE id = $1', [A.coachId])).rows[0];
    const r = await patch(B.tokens.admin, A.coachId, { status: 'disabled' });
    expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
    expect((await patch(B.tokens.admin, randomUUID(), { status: 'disabled' })).status).toBe(404);
    expect((await admin.query('SELECT status, is_admin, is_coach FROM users WHERE id = $1', [A.coachId])).rows[0]).toEqual(before);
  });

  it('a lista da B não mostra ninguém da A', async () => {
    const r = await api<any>(app, 'GET', '/v1/team/users', { token: B.tokens.admin });
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBeGreaterThan(0);
    expect(r.body.items.every((u: any) => !u.email.includes('-a@'))).toBe(true);
  });
});

describe('lista de usuários', () => {
  it('ordena do mais novo ao mais antigo, pagina por cursor, filtra e esconde usuário apagado', async () => {
    for (let i = 0; i < 5; i++) await createUser(admin, A, `lista${i}@exemplo.test`);
    await admin.query(`INSERT INTO users (tenant_id, email, name, status) VALUES ($1, 'apagado1@exemplo.test', 'Usuário apagado', 'erased')`, [A.tenantId]);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const r = await api<any>(app, 'GET', `/v1/team/users?limit=2${cursor ? `&cursor=${cursor}` : ''}`, { token: A.tokens.admin });
      expect(r.status).toBe(200);
      expect(r.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...r.body.items.map((u: any) => u.email));
      expect(r.text).not.toMatch(/password|argon2/i);
      if (!r.body.nextCursor) break;
      cursor = r.body.nextCursor;
    }
    expect(seen).toContain('lista4@exemplo.test');
    expect(seen).not.toContain('apagado1@exemplo.test');
    const order = (await admin.query(`SELECT email FROM users WHERE tenant_id = $1 AND status IN ('active','disabled') ORDER BY created_at DESC, id DESC`, [A.tenantId])).rows.map((x) => x.email);
    expect(seen).toEqual(order);
    const athletes = await api<any>(app, 'GET', '/v1/team/users?role=athlete', { token: A.tokens.admin });
    expect(athletes.body.items.every((u: any) => u.roles.athlete)).toBe(true);
    await admin.query(`UPDATE users SET status = 'disabled' WHERE email = 'lista0@exemplo.test'`);
    const disabled = await api<any>(app, 'GET', '/v1/team/users?status=disabled', { token: A.tokens.admin });
    expect(disabled.body.items.map((u: any) => u.email)).toContain('lista0@exemplo.test');
    expect(disabled.body.items.every((u: any) => u.status === 'disabled')).toBe(true);
  });

  it('cursor inválido e limite fora da faixa dão 400', async () => {
    expect((await api(app, 'GET', '/v1/team/users?cursor=lixo', { token: A.tokens.admin })).status).toBe(400);
    expect((await api(app, 'GET', '/v1/team/users?limit=0', { token: A.tokens.admin })).status).toBe(400);
    expect((await api(app, 'GET', '/v1/team/users?limit=101', { token: A.tokens.admin })).status).toBe(400);
  });
});
