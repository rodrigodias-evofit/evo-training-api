import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GlobalContextUnavailableError } from '../../src/platform/db/index.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { errText, makeDb } from '../support/tenant-db.js';

let td: TestDatabase;
let admin: pg.Client;
let ctx: ReturnType<typeof makeDb>;
const A = randomUUID();

beforeAll(async () => {
  td = await createTestDatabase('global');
  admin = await connect(td.adminUrl);
  // Sonda com a política de audit_log de D-4: evo_ops grava só com tenant_id nulo; app só na própria equipe.
  await admin.query(`
    CREATE SCHEMA probe;
    GRANT USAGE ON SCHEMA probe TO app, evo_ops;
    CREATE TABLE probe.audit_log (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid, action text NOT NULL);
    ALTER TABLE probe.audit_log ENABLE ROW LEVEL SECURITY;
    ALTER TABLE probe.audit_log FORCE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT ON probe.audit_log TO app;
    GRANT INSERT ON probe.audit_log TO evo_ops;
    CREATE POLICY audit_app ON probe.audit_log FOR ALL TO app
      USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
    CREATE POLICY audit_ops_insert ON probe.audit_log FOR INSERT TO evo_ops WITH CHECK (tenant_id IS NULL);
  `);
  ctx = makeDb(td.appUrl, 3, td.opsUrl);
});
afterAll(async () => {
  await ctx?.prisma.onModuleDestroy();
  await admin?.end();
  await td?.drop();
});

describe('Db.globalTransaction (critério 3a)', () => {
  it('roda como evo_ops, sem set_config, e hasTransaction vira true', async () => {
    expect(ctx.db.hasTransaction()).toBe(false);
    const r = await ctx.db.globalTransaction(async () => {
      const row = await ctx.db.client().$queryRaw<{ u: string; t: string | null }[]>`SELECT current_user AS u, current_setting('app.tenant_id', true) AS t`;
      return { ...row[0]!, tx: ctx.db.hasTransaction() };
    });
    expect(r.u).toBe('evo_ops');
    expect(r.t ?? '').toBe('');
    expect(r.tx).toBe(true);
    expect(ctx.db.hasTransaction()).toBe(false);
  });

  it('INSERT com tenant_id nulo passa com evo_ops', async () => {
    const n = await ctx.db.globalTransaction(() => ctx.db.client().$executeRaw`INSERT INTO probe.audit_log (tenant_id, action) VALUES (NULL, 'global')`);
    expect(n).toBe(1);
    const c = await admin.query("SELECT count(*)::int AS n FROM probe.audit_log WHERE tenant_id IS NULL AND action = 'global'");
    expect(c.rows[0].n).toBe(1);
  });

  it('evo_ops não grava com tenant_id de equipe', async () => {
    let err: unknown;
    try {
      await ctx.db.globalTransaction(() => ctx.db.client().$executeRaw`INSERT INTO probe.audit_log (tenant_id, action) VALUES (${A}::uuid, 'x')`);
    } catch (e) { err = e; }
    expect(errText(err)).toMatch(/42501|row-level security/);
  });

  it('o mesmo INSERT com tenant_id nulo falha com o papel app', async () => {
    let err: unknown;
    try {
      await ctx.db.asTenant(A, () => ctx.db.transaction(() => ctx.db.client().$executeRaw`INSERT INTO probe.audit_log (tenant_id, action) VALUES (NULL, 'app')`));
    } catch (e) { err = e; }
    expect(errText(err)).toMatch(/42501|row-level security/);
  });

  it('sem OPS_DATABASE_URL lança GlobalContextUnavailableError', async () => {
    const sem = makeDb(td.appUrl, 2);
    await expect(sem.db.globalTransaction(async () => 1)).rejects.toBeInstanceOf(GlobalContextUnavailableError);
    await sem.prisma.onModuleDestroy();
  });
});
