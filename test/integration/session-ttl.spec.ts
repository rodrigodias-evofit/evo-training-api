// Auditoria final (v0.7.0): a sessão da web vence em 30 dias; a do aplicativo, em 180. As duas caem com 30 dias sem uso.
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

beforeAll(async () => {
  td = await createTestDatabase('sttl');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const ttlDays = async (userId: string, client: string): Promise<number> => {
  const r = await admin.query(
    `SELECT extract(epoch FROM (expires_at - created_at))::float8 / 86400 AS d FROM sessions WHERE user_id = $1 AND client = $2 ORDER BY created_at DESC LIMIT 1`,
    [userId, client],
  );
  return Math.round(Number(r.rows[0].d));
};

describe('prazo da sessão por cliente', () => {
  it('login pela web: a sessão vence em 30 dias; pelo aplicativo: em 180 dias', async () => {
    const email = 'prazo-sessao@exemplo.test';
    const id = await createUser(admin, A, email);
    const web = await api(app, 'POST', '/v1/auth/login', { body: { email, password: TEST_PASSWORD, client: 'web' } });
    const mobile = await api(app, 'POST', '/v1/auth/login', { body: { email, password: TEST_PASSWORD, client: 'mobile' } });
    expect([web.status, mobile.status]).toEqual([200, 200]);
    expect(await ttlDays(id, 'web')).toBe(30);
    expect(await ttlDays(id, 'mobile')).toBe(180);
  });
});
