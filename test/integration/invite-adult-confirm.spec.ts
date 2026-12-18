/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// fix/idade: no convite de aluno (rota 19), quem convida confirma que a pessoa tem 18 anos ou mais (`adultConfirmed: true`).
// Sem a confirmação: 422 VALIDATION_FAILED com o código adult_confirmation_required, e nada é gravado.
// Com ela: o convite grava quem confirmou e quando, e a auditoria `invite.create` registra `adultConfirmed: true`.
// O reenvio (rota 21) não pede de novo: copia quem confirmou e quando.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { ATHLETE_ROLES, COACH_ROLES, createInvite, newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const mailDir = newMailDir();
const REQUIRED = { path: 'adultConfirmed', code: 'adult_confirmation_required' };

beforeAll(async () => {
  td = await createTestDatabase('inviteadult');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

/** Pedido cru da rota 19: o corpo vai como está, sem a ajuda que acrescenta `adultConfirmed`. */
const rawCreate = (body: Record<string, unknown>) =>
  api<any>(app, 'POST', '/v1/team/invites', { token: A.tokens.admin, body, headers: { 'idempotency-key': randomUUID() } });
const resend = (inviteId: string) =>
  api<any>(app, 'POST', `/v1/team/invites/${inviteId}/resend`, { token: A.tokens.admin, headers: { 'idempotency-key': randomUUID() } });
const rowsOf = async (email: string) =>
  (await admin.query('SELECT id, created_at, adult_confirmed_by, adult_confirmed_at FROM invites WHERE email = $1 ORDER BY created_at', [email])).rows;
const auditOf = async (inviteId: string) =>
  (await admin.query(`SELECT actor_user_id, occurred_at, meta FROM audit_log WHERE action = 'invite.create' AND object_id = $1`, [inviteId])).rows;

describe('convite de aluno exige a confirmação de 18 anos ou mais', () => {
  it.each([
    ['sem o campo', {}],
    ['com false', { adultConfirmed: false }],
  ])('%s: 422 VALIDATION_FAILED adult_confirmation_required e nada gravado', async (_label, extra) => {
    const email = `sem-idade-${randomUUID()}@exemplo.test`;
    const r = await rawCreate({ email, roles: ATHLETE_ROLES, coachId: A.coachId, ...extra });
    expect(r.status, r.text).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_FAILED');
    expect(r.body.error.details).toEqual([REQUIRED]);
    expect(await rowsOf(email)).toHaveLength(0);
  });

  it('com true: grava quem confirmou e quando, e a auditoria registra sem dado pessoal', async () => {
    const email = `com-idade-${randomUUID()}@exemplo.test`;
    const r = await rawCreate({ email, roles: ATHLETE_ROLES, coachId: A.coachId, adultConfirmed: true });
    expect(r.status, r.text).toBe(201);
    const [row] = await rowsOf(email);
    expect(row.adult_confirmed_by).toBe(A.adminId);
    expect(row.adult_confirmed_at).toBeInstanceOf(Date);
    expect(Math.abs(row.adult_confirmed_at.getTime() - row.created_at.getTime())).toBeLessThan(5000);
    const aud = await auditOf(row.id);
    expect(aud).toHaveLength(1);
    expect(aud[0].actor_user_id).toBe(A.adminId);
    expect(aud[0].meta).toEqual({ roles: { isAdmin: false, isCoach: false, isAthlete: true }, resend: false, adultConfirmed: true });
    expect(JSON.stringify(aud[0].meta)).not.toContain(email);
  });

  it('o reenvio não pede de novo: o novo convite copia quem confirmou e quando', async () => {
    const email = `reenvio-idade-${randomUUID()}@exemplo.test`;
    const c = await createInvite(app, A.tokens.admin, { email, roles: ATHLETE_ROLES, coachId: A.coachId, adultConfirmed: true });
    expect(c.status, c.text).toBe(201);
    const r = await resend(c.body.id);
    expect(r.status, r.text).toBe(200);
    const [first, second] = await rowsOf(email);
    expect(second.id).toBe(r.body.id);
    expect(second.adult_confirmed_by).toBe(first.adult_confirmed_by);
    expect(second.adult_confirmed_at.getTime()).toBe(first.adult_confirmed_at.getTime());
    expect((await auditOf(second.id))[0].meta).toMatchObject({ resend: true, adultConfirmed: true });
  });

  it('convite de aluno antigo, sem confirmação: o reenvio devolve 422 adult_confirmation_required e nada muda', async () => {
    const email = `antigo-${randomUUID()}@exemplo.test`;
    const old = await admin.query(
      `INSERT INTO invites (tenant_id, email, is_athlete, token_hash, expires_at, created_by)
       VALUES ($1, $2::text, true, decode(md5($2::text), 'hex'), now() + interval '72 hours', $3) RETURNING id`,
      [A.tenantId, email, A.adminId],
    );
    const r = await resend(old.rows[0].id);
    expect(r.status, r.text).toBe(422);
    expect(r.body.error.details).toEqual([REQUIRED]);
    expect(await rowsOf(email)).toHaveLength(1);
  });

  it('convite de treinador não pede a confirmação e não grava os campos, mesmo com true', async () => {
    for (const extra of [{}, { adultConfirmed: true }]) {
      const email = `treinador-${randomUUID()}@exemplo.test`;
      const r = await rawCreate({ email, roles: COACH_ROLES, ...extra });
      expect(r.status, r.text).toBe(201);
      const [row] = await rowsOf(email);
      expect([row.adult_confirmed_by, row.adult_confirmed_at]).toEqual([null, null]);
      expect((await auditOf(row.id))[0].meta).not.toHaveProperty('adultConfirmed');
    }
  });

  it('o banco recusa confirmação pela metade ou em convite que não é de aluno', async () => {
    const ins = (isAthlete: boolean, by: string | null, at: string | null) =>
      admin.query(
        `INSERT INTO invites (tenant_id, email, is_athlete, is_coach, token_hash, expires_at, adult_confirmed_by, adult_confirmed_at)
         VALUES ($1, $2::text, $3::boolean, NOT $3::boolean, decode(md5($2::text), 'hex'), now() + interval '1 day', $4::uuid, $5::timestamptz)`,
        [A.tenantId, `chk-${randomUUID()}@exemplo.test`, isAthlete, by, at],
      );
    await expect(ins(true, A.adminId, null)).rejects.toThrow(/invites_adult_confirmed_chk/);
    await expect(ins(true, null, new Date().toISOString())).rejects.toThrow(/invites_adult_confirmed_chk/);
    await expect(ins(false, A.adminId, new Date().toISOString())).rejects.toThrow(/invites_adult_confirmed_chk/);
  });
});
