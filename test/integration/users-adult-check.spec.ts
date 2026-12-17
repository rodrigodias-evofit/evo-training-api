// Critério 13: gatilho users_adult_check (18 anos, em INSERT e em UPDATE de birth_date).
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
beforeAll(async () => {
  td = await createTestDatabase('adult');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
});
afterAll(async () => {
  await admin?.end();
  await td?.drop();
});

// data de hoje em São Paulo menos N anos (e ajuste em dias), calculada pelo próprio banco
const birth = async (years: number, days: number) =>
  (await admin.query(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date - make_interval(years => $1) + make_interval(days => $2))::date::text AS d`, [years, days])).rows[0].d as string;
const insertAthlete = async (b: string) =>
  admin.query(`INSERT INTO users (id, tenant_id, email, name, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo', true, $4)`, [randomUUID(), A.tenantId, `${randomUUID()}@exemplo.test`, b]);

describe('users_adult_check', () => {
  it('INSERT com 17 anos e 364 dias falha com AGE_UNDER_18', async () => {
    await expect(insertAthlete(await birth(18, 1))).rejects.toThrow(/AGE_UNDER_18/);
  });
  it('INSERT com exatamente 18 anos entra', async () => {
    await expect(insertAthlete(await birth(18, 0))).resolves.toBeTruthy();
  });
  it('UPDATE de birth_date para menos de 18 anos falha', async () => {
    await expect(admin.query(`UPDATE users SET birth_date = $1 WHERE id = $2`, [await birth(17, 0), A.athleteId])).rejects.toThrow(/AGE_UNDER_18/);
    await expect(admin.query(`UPDATE users SET birth_date = $1 WHERE id = $2`, [await birth(30, 0), A.athleteId])).resolves.toBeTruthy();
  });
});
