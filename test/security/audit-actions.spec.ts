/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Toda ação de AUDIT_ACTIONS tem um ponto de gravação real (ou está marcada como pendente de outra história), com meta aceito
// pelo esquema fechado, e nenhuma grava e-mail, nome, token ou texto livre.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AUDIT_ACTIONS, type AuditAction } from '../../src/modules/audit/audit.actions.js';
import { auditMetaSchemas } from '../../src/modules/audit/audit.meta.schema.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { acceptBody, ATHLETE_ROLES, brasiliaDate, COACH_ROLES, createInvite, inviteTokenOf, mailsTo, newMailDir, resetTokenOf } from '../support/team-flows.js';
import { createUser } from '../support/users.js';

const matrix = JSON.parse(readFileSync(new URL('./audit-actions.matrix.json', import.meta.url), 'utf8')) as Record<string, string>;
const S_EMAIL = 'sentinela-email-7421@exemplo.test';
const S_NAME = 'SENTINELA-NOME-Aluno Exemplo Sentinela';
const S_PASS = 'SENTINELA-SENHA-9ZqX!42';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const mailDir = newMailDir();

beforeAll(async () => {
  td = await createTestDatabase('auditact');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const call = (method: string, path: string, token?: string, body?: unknown) => api<any>(app, method, path, { token, body });

/** Fluxo curto de verdade (rota HTTP) que grava cada ação `implemented`. */
const triggers: Record<string, () => Promise<void>> = {
  async 'auth.login'() {
    expect((await call('POST', '/v1/auth/login', undefined, { email: A.emails.coach, password: TEST_PASSWORD, client: 'web' })).status).toBe(200);
  },
  async 'auth.login_failed'() {
    expect((await call('POST', '/v1/auth/login', undefined, { email: A.emails.athlete, password: S_PASS, client: 'web' })).status).toBe(401);
  },
  async 'auth.logout'() {
    const l = await call('POST', '/v1/auth/login', undefined, { email: A.emails.athlete, password: TEST_PASSWORD, client: 'web' });
    expect((await call('POST', '/v1/auth/logout', l.body.token)).status).toBe(204);
  },
  async 'auth.password_reset'() {
    expect((await call('POST', '/v1/auth/password-reset/request', undefined, { email: A.emails.athlete })).status).toBe(202);
    const token = resetTokenOf(mailsTo(mailDir, A.emails.athlete).at(-1)!);
    expect((await call('POST', '/v1/auth/password-reset/confirm', undefined, { token, newPassword: S_PASS })).status).toBe(204);
  },
  async 'user.role_change'() {
    const id = await createUser(admin, A, `role-${randomUUID()}@exemplo.test`);
    expect((await call('PATCH', `/v1/team/users/${id}`, A.tokens.admin, { roles: { admin: true } })).status).toBe(200);
  },
  async 'user.disable'() {
    const id = await createUser(admin, A, `off-${randomUUID()}@exemplo.test`);
    expect((await call('PATCH', `/v1/team/users/${id}`, A.tokens.admin, { status: 'disabled' })).status).toBe(200);
  },
  async 'link.change'() {
    expect((await call('PUT', `/v1/team/athletes/${A.athleteId}/coach`, A.tokens.admin, { coachId: A.ids.otherCoachId })).status).toBe(200);
  },
  async 'invite.create'() {
    expect((await createInvite(app, A.tokens.admin, { email: S_EMAIL, roles: COACH_ROLES })).status).toBe(201);
  },
  async 'invite.accept'() {
    const email = `aluno-${randomUUID()}@exemplo.test`;
    expect((await createInvite(app, A.tokens.admin, { email, roles: ATHLETE_ROLES, coachId: A.coachId })).status).toBe(201);
    const token = inviteTokenOf(mailsTo(mailDir, email).at(-1)!);
    const r = await call('POST', '/v1/auth/invites/accept', undefined, acceptBody(token, { name: S_NAME, birthDate: await brasiliaDate(admin, '-30 years') }));
    expect(r.status, r.text).toBe(201);
  },
  async 'authz.denied'() {
    expect((await call('GET', '/v1/team/users', A.tokens.coach)).status).toBe(403);
  },
  async 'team.update'() {
    expect((await call('PATCH', '/v1/team', A.tokens.admin, { name: S_NAME })).status).toBe(200);
  },
};

describe('matriz de ações', () => {
  it('toda ação de AUDIT_ACTIONS tem linha na matriz e toda linha é uma ação declarada', () => {
    expect(Object.keys(matrix).sort()).toEqual([...AUDIT_ACTIONS].sort());
  });

  it('cada linha é implemented ou pending:HIST-ET-NNN, com NNN maior ou igual a 8', () => {
    for (const [action, state] of Object.entries(matrix)) {
      if (state === 'implemented') continue;
      const m = /^pending:HIST-ET-(\d{3})$/.exec(state);
      expect(m, `${action}: ${state}`).not.toBeNull();
      expect(Number(m![1]), action).toBeGreaterThanOrEqual(8);
    }
  });

  it('há um fluxo para cada ação implemented e nenhum para ação pendente', () => {
    const implemented = Object.entries(matrix).filter(([, s]) => s === 'implemented').map(([a]) => a).sort();
    expect(Object.keys(triggers).sort()).toEqual(implemented);
    expect(implemented).toHaveLength(11);
  });

  for (const action of Object.keys(matrix).filter((a) => matrix[a] === 'implemented')) {
    it(`${action}: o fluxo grava a linha, com meta aceito pelo esquema`, async () => {
      const before = (await admin.query('SELECT count(*)::int AS n FROM audit_log WHERE action = $1', [action])).rows[0].n as number;
      const t0 = (await admin.query('SELECT clock_timestamp() AS t')).rows[0].t as Date;
      await triggers[action]!();
      const rows = (await admin.query('SELECT meta, occurred_at FROM audit_log WHERE action = $1 AND occurred_at >= $2::timestamptz - interval \'1 second\' ORDER BY occurred_at', [action, t0])).rows;
      const after = (await admin.query('SELECT count(*)::int AS n FROM audit_log WHERE action = $1', [action])).rows[0].n as number;
      expect(after, `${action} não gravou`).toBeGreaterThan(before);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        const parsed = auditMetaSchemas[action as AuditAction].safeParse(r.meta);
        expect(parsed.success, JSON.stringify(r.meta)).toBe(true);
      }
    });
  }
});

describe('a auditoria não grava e-mail, nome, token nem texto livre', () => {
  it('depois dos fluxos com sentinelas, nenhuma linha de audit_log as contém', async () => {
    const all = (await admin.query(`SELECT action, object_type, actor_roles, request_id, meta::text AS meta FROM audit_log`)).rows;
    expect(all.length).toBeGreaterThan(10);
    const text = JSON.stringify(all).toLowerCase();
    expect(text).not.toContain('sentinela');
    expect(text).not.toMatch(/[^\s"@\\]+@[^\s"@\\]+\.[a-z]{2,}/);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[0-9a-f]{20,}/); // token "<equipe>.<segredo>"
  });

  it('os esquemas de meta só têm texto em campos conhecidos e curtos (campo novo de texto exige revisão aqui)', () => {
    const forbidden = /email|^(mail|name|nome|token|password|senha|note|notes|text|message|body|ip|label|comment)$/i;
    const stringFields: string[] = [];
    const walk = (s: z.ZodType, path: string): void => {
      const def = (s as any).def ?? (s as any)._def;
      switch (def.type) {
        case 'object':
          for (const [k, v] of Object.entries(def.shape as Record<string, z.ZodType>)) {
            expect(k, `${path}.${k}`).not.toMatch(forbidden);
            walk(v, `${path}.${k}`);
          }
          break;
        case 'string': stringFields.push(path); break;
        case 'array': walk(def.element, `${path}[]`); break;
        case 'optional': case 'nullable': walk(def.innerType, path); break;
        default: break; // boolean, number, enum, literal
      }
    };
    for (const [action, schema] of Object.entries(auditMetaSchemas)) walk(schema, action);
    // `id` do UUID também é string: a lista abaixo é só do que NÃO é UUID nem enum.
    const free = stringFields.filter((p) => !/(sessionId|exportId|fromCoachId|toCoachId)$/.test(p)).sort();
    expect(free).toEqual([
      'access.health_read.reason', 'ai.call.model', 'ai.call.status', 'authz.denied.method', 'authz.denied.route', 'authz.denied.rule', 'team.update.fields[]',
    ]);
  });

  it('esses campos de texto recebem só valor fixo do código (regra, método, padrão de rota, nome de campo), nunca dado do pedido', async () => {
    const r = await admin.query(`SELECT meta FROM audit_log WHERE action = 'authz.denied'`);
    for (const row of r.rows) {
      expect(row.meta.rule).toMatch(/^(roles|access:[a-z.]+)$/);
      expect(row.meta.route).toMatch(/^\/[A-Za-z0-9/_:-]*$/);
      expect(row.meta.route).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
    }
    const t = await admin.query(`SELECT meta FROM audit_log WHERE action = 'team.update'`);
    for (const row of t.rows) for (const f of row.meta.fields) expect(['name', 'accentHex', 'logoUrl']).toContain(f);
  });
});
