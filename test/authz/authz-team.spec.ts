/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 9: rotas de administração da equipe. Treinador e aluno recebem 403, sem token 401, outra equipe 404.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
let inviteId: string;

beforeAll(async () => {
  td = await createTestDatabase('authzteam');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir: newMailDir() });
  const r = await api<any>(app, 'POST', '/v1/team/invites', {
    token: A.tokens.admin, body: { email: 'authz1@exemplo.test', roles: { admin: false, coach: true, athlete: false } }, headers: { 'idempotency-key': randomUUID() },
  });
  inviteId = r.body.id;
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

interface Route { n: number; label: string; method: string; path: () => string; body?: unknown; headers?: () => Record<string, string> }
const idem = () => ({ 'idempotency-key': randomUUID() });
const routes: Route[] = [
  { n: 16, label: 'PATCH /v1/team', method: 'PATCH', path: () => '/v1/team', body: { name: 'Nome Novo' } },
  { n: 17, label: 'GET /v1/team/users', method: 'GET', path: () => '/v1/team/users' },
  { n: 18, label: 'PATCH /v1/team/users/:userId', method: 'PATCH', path: () => `/v1/team/users/${A.coachId}`, body: { status: 'disabled' } },
  { n: 19, label: 'POST /v1/team/invites', method: 'POST', path: () => '/v1/team/invites', body: { email: 'x1@exemplo.test', roles: { admin: false, coach: true, athlete: false } }, headers: idem },
  { n: 20, label: 'GET /v1/team/invites', method: 'GET', path: () => '/v1/team/invites' },
  { n: 21, label: 'POST /v1/team/invites/:inviteId/resend', method: 'POST', path: () => `/v1/team/invites/${inviteId}/resend`, headers: idem },
  { n: 22, label: 'DELETE /v1/team/invites/:inviteId', method: 'DELETE', path: () => `/v1/team/invites/${inviteId}` },
];
const call = (r: Route, token?: string) => api<any>(app, r.method, r.path(), { token, body: r.body, headers: r.headers?.() });

describe('critério 9: papel por rota', () => {
  it.each(routes.map((r) => [`${r.n} ${r.label}`, r] as const))('%s: 401 sem token, 403 para treinador e aluno', async (_l, r) => {
    expect((await call(r)).status).toBe(401);
    for (const token of [A.tokens.coach, A.tokens.athlete]) {
      const res = await call(r, token);
      expect([res.status, res.body.error.code]).toEqual([403, 'FORBIDDEN']);
    }
  });

  it('as recusas ficam na auditoria (authz.denied) e nada mudou no banco', async () => {
    const n = await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'authz.denied'`);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(routes.length * 2);
    expect((await admin.query(`SELECT status FROM users WHERE id = $1`, [A.coachId])).rows[0].status).toBe('active');
    expect((await admin.query(`SELECT name FROM teams WHERE id = $1`, [A.tenantId])).rows[0].name).toBe(A.name);
    expect((await admin.query(`SELECT revoked_at FROM invites WHERE id = $1`, [inviteId])).rows[0].revoked_at).toBeNull();
  });

  it('a rota 15 (GET /v1/team) serve a qualquer papel; 401 sem token', async () => {
    expect((await api(app, 'GET', '/v1/team')).status).toBe(401);
    for (const token of [A.tokens.admin, A.tokens.coach, A.tokens.athlete]) {
      const r = await api<any>(app, 'GET', '/v1/team', { token });
      expect(r.status).toBe(200);
      expect(r.body.id).toBe(A.tenantId);
    }
  });

  it('o administrador passa pelas rotas (não recebe 401 nem 403)', async () => {
    for (const r of routes.filter((x) => x.n !== 22)) {
      const res = await call(r, A.tokens.admin);
      expect([401, 403]).not.toContain(res.status);
    }
  });
});

describe('equipe B não alcança a equipe A', () => {
  it('id de outra equipe devolve 404 em usuário e convite; B só vê a própria equipe', async () => {
    const t = B.tokens.admin;
    expect((await api(app, 'PATCH', `/v1/team/users/${A.athleteId}`, { token: t, body: { status: 'disabled' } })).status).toBe(404);
    expect((await api(app, 'POST', `/v1/team/invites/${inviteId}/resend`, { token: t, headers: idem() })).status).toBe(404);
    expect((await api(app, 'DELETE', `/v1/team/invites/${inviteId}`, { token: t })).status).toBe(404);
    const team = await api<any>(app, 'GET', '/v1/team', { token: t });
    expect(team.body.id).toBe(B.tenantId);
    expect(team.text).not.toContain(A.name);
    const users = await api<any>(app, 'GET', '/v1/team/users', { token: t });
    expect(users.text).not.toContain(A.emails.coach);
    const invites = await api<any>(app, 'GET', '/v1/team/invites', { token: t });
    expect(invites.text).not.toContain('authz1@exemplo.test'); // só o convite da própria equipe
    const rename = await api<any>(app, 'PATCH', '/v1/team', { token: t, body: { name: 'Nome da B' } });
    expect(rename.status).toBe(200);
    expect((await admin.query('SELECT name FROM teams WHERE id = $1', [A.tenantId])).rows[0].name).not.toBe('Nome da B'); // a A pode ter sido renomeada pelo próprio administrador acima
  });

  it('as rotas públicas 3 a 6 não pedem token', async () => {
    expect((await api(app, 'POST', '/v1/auth/password-reset/request', { body: { email: 'a@b.test' } })).status).toBe(202);
    expect((await api(app, 'POST', '/v1/auth/password-reset/confirm', { body: { token: 'x', newPassword: 'qualquer-senha-longa' } })).status).toBe(410);
    expect((await api(app, 'POST', '/v1/auth/invites/inspect', { body: { token: 'x' } })).status).toBe(410);
    expect((await api(app, 'POST', '/v1/auth/invites/accept', { body: { token: 'x', name: 'n', password: 'qualquer-senha-longa', acceptedDocs: [], client: 'web' } })).status).toBe(410);
  });
});
