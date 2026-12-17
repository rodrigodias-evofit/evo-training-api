/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Isolamento entre equipes (rotas 18, 21, 22, 23 e 28) e AccessGate: 404 idêntico, authz.denied na recusa, necessidade ainda não disponível.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessGate } from '../../src/modules/access/index.js';
import { Db } from '../../src/platform/db/index.js';
import { ForbiddenError } from '../../src/platform/errors/index.js';
import { als } from '../../src/platform/tenancy/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
let inviteA: string;

beforeAll(async () => {
  td = await createTestDatabase('xteam404');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir: newMailDir() });
  inviteA = A.ids.inviteId!;
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const idem = () => ({ 'idempotency-key': randomUUID() });
const strip = (b: any) => ({ ...b, error: { ...b.error, requestId: '-' } });

describe('equipe B (administrador e treinador) com ids da equipe A', () => {
  const calls: Array<[string, (t: string) => Promise<any>]> = [
    ['18 PATCH users', (t) => api(app, 'PATCH', `/v1/team/users/${A.athleteId}`, { token: t, body: { status: 'disabled' } })],
    ['21 resend', (t) => api(app, 'POST', `/v1/team/invites/${inviteA}/resend`, { token: t, headers: idem() })],
    ['22 DELETE invite', (t) => api(app, 'DELETE', `/v1/team/invites/${inviteA}`, { token: t })],
    ['23 PUT coach', (t) => api(app, 'PUT', `/v1/team/athletes/${A.athleteId}/coach`, { token: t, body: { coachId: B.coachId } })],
    ['28 resumo', (t) => api(app, 'GET', `/v1/athletes/${A.athleteId}`, { token: t })],
  ];
  it.each(calls.map(([l, f]) => [l, f] as const))('%s dá 404 para o administrador da B (e nada muda na A)', async (label, f) => {
    const r = await f(B.tokens.admin);
    // a 28 e as rotas de administrador respondem 404; o treinador da B nas rotas de administrador recebe 403 antes
    expect([label, r.status, r.body.error.code]).toEqual([label, 404, 'NOT_FOUND']);
    expect((await admin.query('SELECT status FROM users WHERE id = $1', [A.athleteId])).rows[0].status).toBe('active');
    expect((await admin.query('SELECT 1 FROM invites WHERE id = $1 AND revoked_at IS NULL', [inviteA])).rowCount).toBe(1);
    expect((await admin.query('SELECT coach_id FROM athlete_links WHERE athlete_id = $1 AND ended_at IS NULL', [A.athleteId])).rows[0].coach_id).toBe(A.coachId);
  });
  it('o treinador da B no resumo (28) de aluno da A também recebe 404, com o corpo igual ao de um id inexistente', async () => {
    const cross = await api<any>(app, 'GET', `/v1/athletes/${A.athleteId}`, { token: B.tokens.coach });
    const ghost = await api<any>(app, 'GET', `/v1/athletes/${randomUUID()}`, { token: B.tokens.coach });
    expect([cross.status, ghost.status]).toEqual([404, 404]);
    expect(strip(cross.body)).toEqual(strip(ghost.body));
  });
});

describe('404 idêntico: objeto de outra equipe, usuário que não é aluno, id inexistente e id malformado', () => {
  it('rota 28 devolve o mesmo corpo nos quatro casos (fora o requestId)', async () => {
    const t = A.tokens.admin;
    const get = (id: string) => api<any>(app, 'GET', `/v1/athletes/${id}`, { token: t });
    const results = [await get(B.athleteId), await get(A.coachId), await get(randomUUID()), await get('nao-e-um-uuid')];
    expect(results.map((r) => r.status)).toEqual([404, 404, 404, 404]);
    const bodies = results.map((r) => JSON.stringify(strip(r.body)));
    expect(new Set(bodies).size).toBe(1);
  });
  it('rota 23: aluno de outra equipe, usuário que não é aluno e id inexistente dão o mesmo 404', async () => {
    const put = (id: string) => api<any>(app, 'PUT', `/v1/team/athletes/${id}/coach`, { token: A.tokens.admin, body: { coachId: A.coachId } });
    const results = [await put(B.athleteId), await put(A.coachId), await put(randomUUID())];
    expect(results.map((r) => r.status)).toEqual([404, 404, 404]);
    expect(new Set(results.map((r) => JSON.stringify(strip(r.body)))).size).toBe(1);
  });
  it('me de quem não é aluno dá o mesmo 404', async () => {
    const a = await api<any>(app, 'GET', '/v1/athletes/me', { token: A.tokens.coach });
    const b = await api<any>(app, 'GET', `/v1/athletes/${randomUUID()}`, { token: A.tokens.coach });
    expect([a.status, b.status]).toEqual([404, 404]);
    expect(strip(a.body)).toEqual(strip(b.body));
  });
});

describe('AccessGate', () => {
  it('uma recusa grava authz.denied (regra, método, rota) mesmo com a resposta de erro', async () => {
    const before = (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'authz.denied' AND meta->>'rule' = 'access:athlete.summary'`)).rows[0].n;
    const r = await api<any>(app, 'GET', `/v1/athletes/${A.athleteId}`, { token: A.ids.otherCoachToken });
    expect([r.status, r.body.error.code]).toEqual([403, 'FORBIDDEN']);
    const rows = (await admin.query(`SELECT actor_user_id, subject_user_id, meta FROM audit_log WHERE action = 'authz.denied' AND meta->>'rule' = 'access:athlete.summary' ORDER BY occurred_at DESC LIMIT 1`)).rows;
    const n = (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'authz.denied' AND meta->>'rule' = 'access:athlete.summary'`)).rows[0].n;
    expect(n).toBe(before + 1);
    expect(rows[0].actor_user_id).toBe(A.ids.otherCoachId);
    expect(rows[0].subject_user_id).toBe(A.athleteId);
    expect(rows[0].meta).toEqual({ rule: 'access:athlete.summary', method: 'GET', route: '/v1/athletes/:athleteId' });
  });

  it('um acesso permitido não grava authz.denied', async () => {
    const n = async () => (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'authz.denied'`)).rows[0].n as number;
    const before = await n();
    expect((await api(app, 'GET', `/v1/athletes/${A.athleteId}`, { token: A.tokens.coach })).status).toBe(200);
    expect(await n()).toBe(before);
  });

  it('necessidade que o gate não conhece nega com erro de programa; saúde nunca vai ao administrador', async () => {
    const gate = app.get(AccessGate);
    const db = app.get(Db);
    const actor = { userId: A.adminId, roles: { admin: true, coach: false, athlete: false } } as any;
    // quadro (C4) ainda não existe
    await expect(gate.forAthlete(actor, A.athleteId, { board: true } as any, 'athlete.summary')).rejects.toThrow('GATE_NEED_NOT_AVAILABLE_YET');
    // autorização exige transação aberta (o registro de acesso vai nela)
    for (const need of [{ consent: ['health'] }, { consent: ['album'], link: true }] as any[]) {
      await expect(gate.forAthlete(actor, A.athleteId, need, 'athlete.summary')).rejects.toThrow('GATE_REQUIRES_TX');
    }
    // com transação, o administrador recebe 403 mesmo com adminOk
    for (const need of [{ consent: ['health'], adminOk: true }, { consent: ['album'], link: true, adminOk: true }] as any[]) {
      await expect(
        als.run({ requestId: 'x', tenantId: A.tenantId, actor, inTx: false }, () => db.transaction(() => gate.forAthlete(actor, A.athleteId, need, 'athlete.summary'))),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});
