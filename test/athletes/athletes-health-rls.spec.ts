// HIST-ET-011, critério 2: como equipe B, nada de `injuries` (dado de saúde) nem das outras três tabelas da equipe A é lido, alterado, apagado ou inserido.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/platform/db/db.js';
import type { PrismaService } from '../../src/platform/db/prisma.service.js';
import { tableRegistry } from '../../src/platform/db/table-registry.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { errText, makeDb } from '../support/tenant-db.js';

let td: TestDatabase;
let admin: pg.Client;
let prisma: PrismaService;
let db: Db;
let A: TeamSeed;
let B: TeamSeed;
const asTeam = <T>(t: TeamSeed, fn: () => Promise<T>) => db.asTenant(t.tenantId, () => db.transaction(fn));
const q = <T>(sql: string, ...p: unknown[]) => db.client().$queryRawUnsafe<T[]>(sql, ...p);

beforeAll(async () => {
  td = await createTestDatabase('athhealthrls');
  admin = await connect(td.adminUrl);
  ({ prisma, db } = makeDb(td.appUrl, 3));
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
});
afterAll(async () => {
  await prisma?.onModuleDestroy();
  await admin?.end();
  await td?.drop();
});

describe('registro', () => {
  it('só `injuries` é dado de saúde entre as quatro tabelas, e todas têm o aluno como coluna', () => {
    const t = tableRegistry.filter((x) => ['athlete_profiles', 'athlete_equipment', 'athlete_marks', 'injuries'].includes(x.name));
    expect(t.map((x) => [x.name, x.health, x.athleteColumn])).toEqual([
      ['athlete_profiles', false, 'athlete_id'], ['athlete_equipment', false, 'athlete_id'], ['athlete_marks', false, 'athlete_id'], ['injuries', true, 'athlete_id'],
    ]);
  });
});

describe.each(['athlete_profiles', 'athlete_equipment', 'athlete_marks', 'injuries'])('%s: equipe B contra a equipe A', (table) => {
  it('a equipe A lê a própria linha (o cenário tem uma por equipe)', async () => {
    expect((await asTeam(A, () => q(`SELECT 1 FROM ${table} WHERE athlete_id = $1::uuid`, A.athleteId))).length).toBeGreaterThan(0);
  });
  it('SELECT, UPDATE e DELETE da equipe B não alcançam a linha da A', async () => {
    expect(await asTeam(B, () => q(`SELECT 1 FROM ${table} WHERE athlete_id = $1::uuid`, A.athleteId))).toHaveLength(0);
    const upd = table === 'injuries' ? `UPDATE injuries SET note_enc = NULL WHERE athlete_id = $1::uuid` : table === 'athlete_profiles' ? `UPDATE athlete_profiles SET show_on_board = true WHERE athlete_id = $1::uuid` : table === 'athlete_marks' ? `UPDATE athlete_marks SET one_rm_kg = 1 WHERE athlete_id = $1::uuid` : `UPDATE athlete_equipment SET equipment_code = 'band' WHERE athlete_id = $1::uuid`;
    expect(await asTeam(B, () => db.client().$executeRawUnsafe(upd, A.athleteId))).toBe(0);
    expect(await asTeam(B, () => db.client().$executeRawUnsafe(`DELETE FROM ${table} WHERE athlete_id = $1::uuid`, A.athleteId))).toBe(0);
    expect((await admin.query(`SELECT 1 FROM ${table} WHERE athlete_id = $1`, [A.athleteId])).rowCount).toBeGreaterThan(0);
  });
  it('sem contexto de equipe nada aparece', async () => {
    await admin.query('SELECT 1');
    // o cliente `app` sem set_config devolve 0 linhas
    const c = await connect(td.appUrl);
    try {
      expect((await c.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    } finally {
      await c.end();
    }
  });
});

describe('injuries: escrita cruzada e apagamento da própria equipe', () => {
  it('a equipe B não insere lesão com o tenant_id da equipe A (42501)', async () => {
    await expect(
      asTeam(B, () =>
        db.client().$executeRawUnsafe(`INSERT INTO injuries (tenant_id, athlete_id, region, status, started_on, recorded_by) VALUES ($1::uuid, $2::uuid, 'knee', 'active', '2027-01-05', $3::uuid)`, A.tenantId, A.athleteId, A.coachId),
      ),
    ).rejects.toSatisfy((e) => /42501|row-level security|permission denied/i.test(errText(e)));
  });
  it('a equipe dona pode apagar a própria lesão (o papel app mantém DELETE para a revogação com apagamento)', async () => {
    const id = (await admin.query(`INSERT INTO injuries (tenant_id, athlete_id, region, status, started_on, recorded_by) VALUES ($1, $2, 'hip', 'active', '2027-01-05', $3) RETURNING id`, [B.tenantId, B.athleteId, B.coachId])).rows[0].id;
    expect(await asTeam(B, () => db.client().$executeRawUnsafe('DELETE FROM injuries WHERE id = $1::uuid', id))).toBe(1);
    expect((await admin.query('SELECT 1 FROM injuries WHERE id = $1', [id])).rowCount).toBe(0);
  });
  it('a lesão da equipe A segue intacta depois de todas as tentativas', async () => {
    expect((await admin.query(`SELECT region, status FROM injuries WHERE athlete_id = $1`, [A.athleteId])).rows).toEqual([{ region: 'shoulder', status: 'active' }]);
  });
});
