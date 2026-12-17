/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 4: menor de 18 anos é recusado sem gravar nada; o dia em que completa 18 já vale (hoje em Brasília).
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { acceptBody, ATHLETE_ROLES, brasiliaDate, COACH_ROLES, createInvite, inviteTokenOf, mailsTo, newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const mailDir = newMailDir();
type Err = { error: { code: string } };

beforeAll(async () => {
  td = await createTestDatabase('age');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

async function athleteInvite(email: string, roles = ATHLETE_ROLES) {
  const r = await createInvite(app, A.tokens.admin, { email, roles });
  expect(r.status, r.text).toBe(201);
  return inviteTokenOf(mailsTo(mailDir, email).at(-1)!);
}
const counts = async () => ({
  users: (await admin.query('SELECT count(*)::int AS n FROM users')).rows[0].n,
  terms: (await admin.query('SELECT count(*)::int AS n FROM terms_acceptances')).rows[0].n,
  sessions: (await admin.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n,
});

describe('idade mínima de 18 anos', () => {
  it('17 anos e 364 dias: AGE_UNDER_18, nenhuma linha em users, terms_acceptances, sessions nem invites.used_at', async () => {
    const token = await athleteInvite('menor1@exemplo.test');
    const before = await counts();
    const birth = await brasiliaDate(admin, '-18 years +1 day'); // faz 18 amanhã
    const r = await api<Err>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: birth }) });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('AGE_UNDER_18');
    expect(await counts()).toEqual(before);
    expect((await admin.query(`SELECT used_at FROM invites WHERE email = 'menor1@exemplo.test'`)).rows[0].used_at).toBeNull();
    expect((await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'invite.accept'`)).rows[0].n).toBe(0);
  });

  it('o dia em que completa 18 anos já vale (hoje em Brasília)', async () => {
    const token = await athleteInvite('exato1@exemplo.test');
    const birth = await brasiliaDate(admin, '-18 years');
    const r = await api<any>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: birth }) });
    expect(r.status, r.text).toBe(201);
    expect(r.body.user.roles).toEqual(ATHLETE_ROLES);
    expect((await admin.query(`SELECT to_char(birth_date, 'YYYY-MM-DD') AS d FROM users WHERE email = 'exato1@exemplo.test'`)).rows[0].d).toBe(birth);
  });

  it('aluno sem birthDate devolve 422 e não grava nada', async () => {
    const token = await athleteInvite('semdata1@exemplo.test');
    const before = await counts();
    const r = await api<Err>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token) });
    expect(r.status).toBe(422);
    expect(await counts()).toEqual(before);
    expect((await admin.query(`SELECT used_at FROM invites WHERE email = 'semdata1@exemplo.test'`)).rows[0].used_at).toBeNull();
  });

  it('menor com senha fraca: a idade vem antes (passo 3) e nada é gravado', async () => {
    const token = await athleteInvite('menor2@exemplo.test');
    const before = await counts();
    const birth = await brasiliaDate(admin, '-17 years');
    const r = await api<Err>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: birth, password: 'curta' }) });
    expect(r.body.error.code).toBe('AGE_UNDER_18');
    expect(await counts()).toEqual(before);
  });

  it('o convite continua aberto e vale depois com a data certa', async () => {
    const token = await athleteInvite('menor3@exemplo.test');
    const bad = await api<Err>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: await brasiliaDate(admin, '-10 years') }) });
    expect(bad.status).toBe(422);
    const ok = await api(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: await brasiliaDate(admin, '-30 years') }) });
    expect(ok.status).toBe(201);
  });

  it('data de nascimento no futuro ou mal escrita é recusada', async () => {
    const token = await athleteInvite('futuro1@exemplo.test');
    const before = await counts();
    expect((await api<Err>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: await brasiliaDate(admin, '+1 year') }) })).body.error.code).toBe('AGE_UNDER_18');
    expect((await api(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: '31/12/1990' }) })).status).toBe(400);
    expect(await counts()).toEqual(before);
  });

  it('a segunda barreira: o gatilho users_adult_check também recusa a data de menor num INSERT direto', async () => {
    const c = await connect(td.appUrl);
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [A.tenantId]);
      await expect(
        c.query(`INSERT INTO users (tenant_id, email, name, is_athlete, birth_date) VALUES ($1, 'gatilho1@exemplo.test', 'X', true, (now() AT TIME ZONE 'America/Sao_Paulo')::date - interval '17 years')`, [A.tenantId]),
      ).rejects.toThrow(/AGE_UNDER_18/);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });

  it('administrador ou treinador não precisa de data de nascimento', async () => {
    const r = await createInvite(app, A.tokens.admin, { email: 'coach-sem-data@exemplo.test', roles: COACH_ROLES });
    expect(r.status).toBe(201);
    const token = inviteTokenOf(mailsTo(mailDir, 'coach-sem-data@exemplo.test').at(-1)!);
    expect((await api(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token) })).status).toBe(201);
  });
});
