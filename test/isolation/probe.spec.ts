// T-2. A tabela de sonda vive no esquema `probe`, fora de `public`, para não entrar no registro.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantContextMissingError, type Db } from '../../src/platform/db/index.js';
import type { PrismaService } from '../../src/platform/db/prisma.service.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { errText, makeDb } from '../support/tenant-db.js';

const A = randomUUID();
const B = randomUUID();
let td: TestDatabase;
let admin: pg.Client;
let prisma: PrismaService;
let db: Db;

beforeAll(async () => {
  td = await createTestDatabase('probe');
  admin = await connect(td.adminUrl);
  await admin.query(`
    CREATE SCHEMA probe;
    GRANT USAGE ON SCHEMA probe TO app;
    CREATE TABLE probe.items (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL, label text NOT NULL, UNIQUE (tenant_id, id));
    SELECT evo_enable_tenant_rls('probe.items', 'crud');
  `);
  for (const t of [A, B]) {
    for (let i = 0; i < 5; i++) await admin.query('INSERT INTO probe.items (tenant_id, label) VALUES ($1, $2)', [t, `item ${i}`]);
  }
  ({ prisma, db } = makeDb(td.appUrl, 3));
});
afterAll(async () => {
  await prisma?.onModuleDestroy();
  await admin?.end();
  await td?.drop();
});

const inTenant = <T>(tenant: string, fn: () => Promise<T>) => db.asTenant(tenant, () => db.transaction(fn));

describe('isolamento por equipe (RLS)', () => {
  it('60 pedidos concorrentes de duas equipes em pool de 3: zero linha cruzada', async () => {
    const jobs = Array.from({ length: 60 }, (_, i) => {
      const tenant = i % 2 ? A : B;
      return inTenant(tenant, async () => {
        const rows = await db.client().$queryRaw<{ tenant_id: string }[]>`SELECT tenant_id FROM probe.items`;
        return { tenant, rows };
      });
    });
    const results = await Promise.all(jobs);
    expect(results).toHaveLength(60);
    for (const { tenant, rows } of results) {
      expect(rows.length).toBe(5);
      expect(rows.every((r) => r.tenant_id === tenant)).toBe(true);
    }
  });

  it('sem contexto: Db.client() lança erro e consulta direta devolve zero linha', async () => {
    expect(() => db.client()).toThrow(TenantContextMissingError);
    await expect(db.transaction(async () => 1)).rejects.toBeInstanceOf(TenantContextMissingError);
    const rows = await prisma.raw.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM probe.items`;
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('a equipe não vaza para a conexão seguinte do pool (set_config local)', async () => {
    await inTenant(A, async () => db.client().$queryRaw`SELECT 1`);
    for (let i = 0; i < 6; i++) {
      const r = await prisma.raw.$queryRaw<{ v: string | null }[]>`SELECT current_setting('app.tenant_id', true) AS v`;
      expect(r[0]!.v ?? '').toBe('');
    }
  });

  it('escrita em outra equipe é recusada pela WITH CHECK', async () => {
    let err: unknown;
    try {
      await inTenant(A, () => db.client().$executeRaw`INSERT INTO probe.items (tenant_id, label) VALUES (${B}::uuid, 'invasor')`);
    } catch (e) {
      err = e;
    }
    // SQLSTATE 42501 (insufficient_privilege) com o texto da política: a recusa vem da RLS, não de outro erro.
    expect(errText(err)).toContain('42501');
    expect(errText(err)).toContain('new row violates row-level security policy');
    const n = await admin.query('SELECT count(*)::int AS n FROM probe.items WHERE label = $1', ['invasor']);
    expect(n.rows[0].n).toBe(0);
  });

  it('INSERT na própria equipe funciona', async () => {
    const n = await inTenant(A, () => db.client().$executeRaw`INSERT INTO probe.items (tenant_id, label) VALUES (${A}::uuid, 'meu')`);
    expect(n).toBe(1);
    await admin.query("DELETE FROM probe.items WHERE label = 'meu'");
  });

  it('UPDATE e DELETE em linha de outra equipe afetam 0 linhas', async () => {
    const upd = await inTenant(A, () => db.client().$executeRaw`UPDATE probe.items SET label = 'x' WHERE tenant_id = ${B}::uuid`);
    const del = await inTenant(A, () => db.client().$executeRaw`DELETE FROM probe.items WHERE tenant_id = ${B}::uuid`);
    expect(upd).toBe(0);
    expect(del).toBe(0);
    const n = await admin.query('SELECT count(*)::int AS n FROM probe.items WHERE tenant_id = $1 AND label LIKE $2', [B, 'item %']);
    expect(n.rows[0].n).toBe(5);
  });

  it('app não tem TRUNCATE', async () => {
    let err: unknown;
    try {
      await prisma.raw.$executeRawUnsafe('TRUNCATE probe.items');
    } catch (e) {
      err = e;
    }
    // SQLSTATE 42501 (insufficient_privilege): o papel app não tem TRUNCATE.
    expect(errText(err)).toContain('42501');
    expect(errText(err)).toContain('permission denied');
    const n = await admin.query('SELECT count(*)::int AS n FROM probe.items');
    expect(n.rows[0].n).toBe(10);
  });

  it('Db.hasTransaction: false fora, true dentro', async () => {
    expect(db.hasTransaction()).toBe(false);
    const dentro = await inTenant(A, async () => db.hasTransaction());
    expect(dentro).toBe(true);
  });
});

describe('evo_enable_tenant_rls', () => {
  it('crud: ENABLE, FORCE e política com USING e WITH CHECK', async () => {
    const c = await admin.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'probe.items'::regclass`);
    expect(c.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const p = await admin.query(`SELECT policyname, qual, with_check FROM pg_policies WHERE schemaname='probe' AND tablename='items'`);
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0].policyname).toBe('items_tenant_isolation');
    expect(p.rows[0].qual).toContain('app_tenant_id()');
    expect(p.rows[0].with_check).toContain('app_tenant_id()');
  });

  it('append: instala _no_change e _no_truncate e só dá SELECT e INSERT ao app', async () => {
    await admin.query(`
      CREATE TABLE probe.ledger (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL, note text NOT NULL);
      SELECT evo_enable_tenant_rls('probe.ledger', 'append');
    `);
    const t = await admin.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'probe.ledger'::regclass AND NOT tgisinternal ORDER BY 1`);
    expect(t.rows.map((r) => r.tgname)).toEqual(['ledger_no_change', 'ledger_no_truncate']);
    const g = await admin.query(
      `SELECT privilege_type FROM information_schema.role_table_grants WHERE grantee='app' AND table_schema='probe' AND table_name='ledger' ORDER BY 1`,
    );
    expect(g.rows.map((r) => r.privilege_type)).toEqual(['INSERT', 'SELECT']);
    await admin.query('INSERT INTO probe.ledger (tenant_id, note) VALUES ($1, $2)', [A, 'um']);
    // o gatilho vale até para o papel com BYPASSRLS
    await expect(admin.query("UPDATE probe.ledger SET note = 'x'")).rejects.toMatchObject({ code: '42501' });
    await expect(admin.query('DELETE FROM probe.ledger')).rejects.toMatchObject({ code: '42501' });
    await expect(admin.query('TRUNCATE probe.ledger')).rejects.toMatchObject({ code: '42501' });
  });

  it('modo inválido lança erro', async () => {
    await expect(admin.query(`SELECT evo_enable_tenant_rls('probe.items', 'qualquer')`)).rejects.toThrow(/mode inválido/);
  });

  it('read: só SELECT para o app', async () => {
    await admin.query(`
      CREATE TABLE probe.lookup (id int PRIMARY KEY, tenant_id uuid NOT NULL);
      SELECT evo_enable_tenant_rls('probe.lookup', 'read');
    `);
    const g = await admin.query(
      `SELECT privilege_type FROM information_schema.role_table_grants WHERE grantee='app' AND table_schema='probe' AND table_name='lookup'`,
    );
    expect(g.rows.map((r) => r.privilege_type)).toEqual(['SELECT']);
  });
});
