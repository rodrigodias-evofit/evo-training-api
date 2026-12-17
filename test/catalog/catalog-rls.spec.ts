// Critérios 2 e 16: isolamento do tipo M e verificação de equipe nos filhos.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/platform/db/db.js';
import type { PrismaService } from '../../src/platform/db/prisma.service.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { errText, makeDb } from '../support/tenant-db.js';

let td: TestDatabase;
let admin: pg.Client;
let prisma: PrismaService;
let db: Db;
let A: TeamSeed;
let B: TeamSeed;
let baseId: string;
let baseId2: string;

const asTeam = <T>(t: TeamSeed, fn: () => Promise<T>) => db.asTenant(t.tenantId, () => db.transaction(fn));
const asOps = <T>(fn: () => Promise<T>) => db.globalTransaction(fn);
const insertBase = (slug: string, tenant: string | null = null) =>
  `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions) VALUES (${tenant ? `'${tenant}'` : 'NULL'}, '${slug}', '${slug}', '${slug}', 'squat', 'strength', '${slug.replace(/_/g, ' ')} execucao', ARRAY['knee']) RETURNING id`;

beforeAll(async () => {
  td = await createTestDatabase('catrls');
  admin = await connect(td.adminUrl);
  ({ prisma, db } = makeDb(td.appUrl, 3, td.opsUrl));
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  baseId = (await admin.query(insertBase('base_x'))).rows[0].id;
  baseId2 = (await admin.query(insertBase('base_y'))).rows[0].id;
});
afterAll(async () => {
  await prisma?.onModuleDestroy();
  await admin?.end();
  await td?.drop();
});

describe('exercises: tipo M', () => {
  it('a equipe B vê a base e as da B, não as da A', async () => {
    const rows = await asTeam(B, () => db.client().$queryRaw<{ id: string; tenant_id: string | null }[]>`SELECT id, tenant_id FROM exercises`);
    const tenants = new Set(rows.map((r) => r.tenant_id));
    expect(tenants).toEqual(new Set([null, B.tenantId]));
    expect(rows.map((r) => r.id)).toContain(baseId);
    expect(rows.map((r) => r.id)).not.toContain(A.ids.exerciseId);
    for (const t of ['exercise_equipment', 'exercise_substitutes']) {
      const r = await asTeam(B, () => db.client().$queryRawUnsafe<{ tenant_id: string | null }[]>(`SELECT tenant_id FROM ${t}`));
      expect(r.every((x) => x.tenant_id === null || x.tenant_id === B.tenantId), t).toBe(true);
    }
  });
  it('INSERT com tenant_id nulo falha com 42501 (papel app)', async () => {
    await expect(asTeam(B, () => db.client().$executeRawUnsafe(insertBase('base_z')))).rejects.toSatisfy((e) => /42501|row-level security/.test(errText(e)));
  });
  it('INSERT com a equipe de outro falha', async () => {
    await expect(asTeam(B, () => db.client().$executeRawUnsafe(insertBase('x_a', A.tenantId)))).rejects.toSatisfy((e) => /42501|row-level security/.test(errText(e)));
  });
  it('UPDATE e DELETE de linha base afetam 0 linhas', async () => {
    expect(await asTeam(B, () => db.client().$executeRaw`UPDATE exercises SET name_pt = 'x' WHERE id = ${baseId}::uuid`)).toBe(0);
    expect(await asTeam(B, () => db.client().$executeRaw`DELETE FROM exercises WHERE id = ${baseId}::uuid`)).toBe(0);
    expect(await asTeam(B, () => db.client().$executeRaw`DELETE FROM exercise_equipment WHERE tenant_id IS NULL`)).toBe(0);
    expect((await admin.query('SELECT name_pt FROM exercises WHERE id = $1', [baseId])).rows[0].name_pt).toBe('base_x');
  });
  it('UPDATE de linha de outra equipe afeta 0 linhas', async () => {
    expect(await asTeam(B, () => db.client().$executeRaw`UPDATE exercises SET name_pt = 'x' WHERE id = ${A.ids.exerciseId}::uuid`)).toBe(0);
  });
  it('a equipe não consegue passar a própria linha para a base', async () => {
    await expect(asTeam(B, () => db.client().$executeRaw`UPDATE exercises SET tenant_id = NULL WHERE id = ${B.ids.exerciseId}::uuid`)).rejects.toSatisfy((e) =>
      /42501|row-level security/.test(errText(e)));
  });
  it('evo_ops escreve linha base e não escreve linha com equipe', async () => {
    await asOps(() => db.client().$executeRawUnsafe(insertBase('base_ops').replace(' RETURNING id', '')));
    await expect(asOps(() => db.client().$executeRawUnsafe(insertBase('ops_team', A.tenantId).replace(' RETURNING id', '')))).rejects.toSatisfy((e) =>
      /42501|row-level security/.test(errText(e)));
    expect(await asOps(() => db.client().$executeRaw`UPDATE exercises SET name_pt = 'y' WHERE id = ${A.ids.exerciseId}::uuid`)).toBe(0);
    expect(await asOps(() => db.client().$executeRaw`DELETE FROM exercises WHERE id = ${A.ids.exerciseId}::uuid`)).toBe(0);
  });
  it('sem equipe nenhuma linha da equipe aparece para o papel app', async () => {
    const r = await db.asTenant(randomUUID(), () => db.transaction(() => db.client().$queryRaw<{ tenant_id: string | null }[]>`SELECT tenant_id FROM exercises`));
    expect(r.every((x) => x.tenant_id === null)).toBe(true);
  });
});

describe('filhos e substitutos (auditoria M1)', () => {
  it('exercise_equipment com tenant_id diferente do exercício falha (check_violation)', async () => {
    await expect(admin.query(`INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES ($1, $2, 'band')`, [B.tenantId, A.ids.exerciseId])).rejects.toThrow(
      /tenant_id do filho difere/);
    await expect(admin.query(`INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES (NULL, $1, 'band')`, [A.ids.exerciseId])).rejects.toThrow(/difere/);
    await expect(asOps(() => db.client().$executeRaw`INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES (NULL, ${A.ids.exerciseId}::uuid, 'band')`)).rejects.toSatisfy(
      (e) => /difere|23514|42501/.test(errText(e)));
  });
  it('substituto privado da equipe B para exercício da equipe A falha, como migrator, app e ops', async () => {
    const sql = `INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES ('${A.tenantId}', '${A.ids.exerciseId}', 'barbell', '${B.ids.exerciseFreeId}')`;
    await admin.query('DELETE FROM exercise_substitutes WHERE exercise_id = $1', [A.ids.exerciseId]);
    await expect(admin.query(sql)).rejects.toThrow(/substituto de outra equipe/);
    await expect(asTeam(A, () => db.client().$executeRawUnsafe(sql))).rejects.toSatisfy((e) => /substituto de outra equipe/.test(errText(e)));
    const baseSql = `INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES (NULL, '${baseId}', 'barbell', '${B.ids.exerciseFreeId}')`;
    await expect(asOps(() => db.client().$executeRawUnsafe(baseSql))).rejects.toSatisfy((e) => /substituto de outra equipe/.test(errText(e)));
    expect((await admin.query('SELECT 1 FROM exercise_substitutes WHERE exercise_id = $1', [A.ids.exerciseId])).rowCount).toBe(0);
  });
  it('substituto da base passa para exercício da equipe e para exercício base', async () => {
    await admin.query(`INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES ($1, $2, 'barbell', $3)`, [A.tenantId, A.ids.exerciseId, baseId]);
    await asOps(() => db.client().$executeRaw`INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES (NULL, ${baseId}::uuid, 'barbell', ${baseId2}::uuid)`);
  });
  it('exercício base com substituto da equipe falha', async () => {
    await expect(admin.query(`INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES (NULL, $1, 'band', $2)`, [baseId2, A.ids.exerciseFreeId])).rejects.toThrow(
      /substituto de outra equipe/);
  });
  it('o substituto não pode ser o próprio exercício, e a chave (exercício, equipamento) é única', async () => {
    await expect(admin.query(`INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES ($1, $2, 'band', $2)`, [A.tenantId, A.ids.exerciseId])).rejects.toThrow(
      /exercise_substitutes_distinct_chk/);
    await expect(
      admin.query(`INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES ($1, $2, 'barbell', $3)`, [A.tenantId, A.ids.exerciseId, A.ids.exerciseFreeId]),
    ).rejects.toThrow(/exercise_substitutes_uq/);
  });
});
