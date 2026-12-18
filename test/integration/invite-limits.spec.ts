/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Auditoria final (abuso): rotas 19 e 21. Espera de 60 s entre reenvios do convite do mesmo e-mail (429 INVITE_RESEND_TOO_SOON)
// e teto de 50 convites mais reenvios por equipe em 24 horas (429 INVITE_LIMIT_REACHED). O primeiro reenvio sai na hora.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INVITE_LIMITS } from '../../src/modules/identity/app/invite-admin.service.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { COACH_ROLES, createInvite, mailsTo, newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
const mailDir = newMailDir();

beforeAll(async () => {
  td = await createTestDatabase('invitelim');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const resend = (token: string, inviteId: string) =>
  api<any>(app, 'POST', `/v1/team/invites/${inviteId}/resend`, { token, headers: { 'idempotency-key': randomUUID() } });
const invitesOf = async (email: string): Promise<number> => (await admin.query('SELECT count(*)::int AS n FROM invites WHERE email = $1', [email])).rows[0].n;
/** Reenvio gravado na auditoria há `secondsAgo` segundos (como evo_migrator): simula o tempo passando sem esperar. */
async function pastResend(t: TeamSeed, inviteId: string, secondsAgo: number): Promise<void> {
  await admin.query(
    `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, actor_user_id, actor_roles, action, object_type, object_id, meta)
     VALUES ($1, now() - make_interval(secs => $2::int), 'user', $3, 'admin', 'invite.create', 'invite', $4, '{"roles":{"isAdmin":false,"isCoach":true,"isAthlete":false},"resend":true}')`,
    [t.tenantId, secondsAgo, t.adminId, inviteId],
  );
}
/** `n` convites da equipe criados `hoursAgo` horas atrás (como evo_migrator), cada um com e-mail próprio. */
async function fillInvites(t: TeamSeed, n: number, hoursAgo = 0): Promise<void> {
  await admin.query(
    `INSERT INTO invites (tenant_id, created_at, email, is_coach, token_hash, expires_at, created_by)
     SELECT $1, now() - make_interval(hours => $3::int), 'cota-' || $4::text || '-' || g || '@exemplo.test', true,
            decode(md5($4::text || g::text), 'hex'), now() + interval '72 hours', $2
       FROM generate_series(1, $5::int) g`,
    [t.tenantId, t.adminId, hoursAgo, randomUUID(), n],
  );
}
const lastDay = async (t: TeamSeed): Promise<number> =>
  (await admin.query(`SELECT count(*)::int AS n FROM invites WHERE tenant_id = $1 AND created_at > now() - interval '1 day'`, [t.tenantId])).rows[0].n;

describe('espera entre reenvios do mesmo convite', () => {
  it('os números são 60 s e 50 por equipe em 24 horas', () => {
    expect(INVITE_LIMITS).toEqual({ resendCooldownSec: 60, perTeamPerDay: 50 });
  });

  it('o primeiro reenvio sai na hora; o segundo antes de 60 s recebe 429 INVITE_RESEND_TOO_SOON, sem convite nem e-mail novo', async () => {
    const email = 'espera1@exemplo.test';
    const created = await createInvite(app, A.tokens.admin, { email, roles: COACH_ROLES });
    expect(created.status).toBe(201);
    const first = await resend(A.tokens.admin, created.body.id);
    expect(first.status, first.text).toBe(200);
    const mailsBefore = mailsTo(mailDir, email).length;
    for (const id of [first.body.id, created.body.id]) { // o convite novo e o antigo (revogado) são o mesmo convite do e-mail
      const r = await resend(A.tokens.admin, id);
      expect([r.status, r.body?.error?.code]).toEqual([429, 'INVITE_RESEND_TOO_SOON']);
      const retry = Number(r.headers.get('retry-after'));
      expect(retry).toBeGreaterThanOrEqual(1);
      expect(retry).toBeLessThanOrEqual(60);
      expect(r.body.error.retryAfterSec).toBe(retry);
    }
    expect(await invitesOf(email)).toBe(2);
    expect(mailsTo(mailDir, email)).toHaveLength(mailsBefore);
  });

  it('reenvio há 30 s ainda bloqueia; reenvio há mais de 60 s libera', async () => {
    const email = 'espera2@exemplo.test';
    const created = await createInvite(app, A.tokens.admin, { email, roles: COACH_ROLES });
    await pastResend(A, created.body.id, 30);
    const blocked = await resend(A.tokens.admin, created.body.id);
    expect([blocked.status, blocked.body?.error?.code]).toEqual([429, 'INVITE_RESEND_TOO_SOON']);
    expect(Number(blocked.headers.get('retry-after'))).toBeLessThanOrEqual(31);

    const email3 = 'espera3@exemplo.test';
    const c3 = await createInvite(app, A.tokens.admin, { email: email3, roles: COACH_ROLES });
    await pastResend(A, c3.body.id, 61);
    expect((await resend(A.tokens.admin, c3.body.id)).status).toBe(200);
  });

  it('a espera é por e-mail: reenviar o convite de outro e-mail não espera', async () => {
    const a = await createInvite(app, A.tokens.admin, { email: 'espera4@exemplo.test', roles: COACH_ROLES });
    const b = await createInvite(app, A.tokens.admin, { email: 'espera5@exemplo.test', roles: COACH_ROLES });
    expect((await resend(A.tokens.admin, a.body.id)).status).toBe(200);
    expect((await resend(A.tokens.admin, b.body.id)).status).toBe(200);
  });
});

describe('teto diário por equipe', () => {
  it('no 50º convite das últimas 24 horas, criar e reenviar recebem 429 INVITE_LIMIT_REACHED; a outra equipe segue livre; convite de 25 horas atrás não conta', async () => {
    await fillInvites(B, 30, 25); // fora da janela
    const pending = await createInvite(app, B.tokens.admin, { email: 'cota-reenvio@exemplo.test', roles: COACH_ROLES });
    expect(pending.status).toBe(201);
    await fillInvites(B, INVITE_LIMITS.perTeamPerDay - 1 - (await lastDay(B)));
    expect(await lastDay(B)).toBe(INVITE_LIMITS.perTeamPerDay - 1);

    const fiftieth = await createInvite(app, B.tokens.admin, { email: 'cota-50@exemplo.test', roles: COACH_ROLES });
    expect(fiftieth.status, fiftieth.text).toBe(201);

    const over = await createInvite(app, B.tokens.admin, { email: 'cota-51@exemplo.test', roles: COACH_ROLES });
    expect([over.status, over.body?.error?.code]).toEqual([429, 'INVITE_LIMIT_REACHED']);
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await invitesOf('cota-51@exemplo.test')).toBe(0);

    const rs = await resend(B.tokens.admin, pending.body.id); // primeiro reenvio: a espera não vale, o teto vale
    expect([rs.status, rs.body?.error?.code]).toEqual([429, 'INVITE_LIMIT_REACHED']);
    expect(await invitesOf('cota-reenvio@exemplo.test')).toBe(1);

    expect((await createInvite(app, A.tokens.admin, { email: 'cota-outra@exemplo.test', roles: COACH_ROLES })).status).toBe(201);
  });

  it('pedidos simultâneos não passam do teto (a trava da cota serializa a conta)', async () => {
    const t = A;
    await fillInvites(t, INVITE_LIMITS.perTeamPerDay - 3 - (await lastDay(t)));
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => createInvite(app, t.tokens.admin, { email: `cota-par-${i}@exemplo.test`, roles: COACH_ROLES })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(3);
    for (const r of rs) if (r.status !== 201) expect([r.status, r.body?.error?.code]).toEqual([429, 'INVITE_LIMIT_REACHED']);
    expect(await lastDay(t)).toBe(INVITE_LIMITS.perTeamPerDay);
  });
});
