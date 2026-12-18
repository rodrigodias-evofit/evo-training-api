// Critério 10: audit_log só aceita acréscimo (e o registro nasce na mesma transação da ação).
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../../src/modules/audit/index.js';
import { AuditRepository } from '../../src/modules/audit/infra/audit.repository.js';
import { SideTransaction } from '../../src/platform/db/index.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { makeDb } from '../support/tenant-db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let app: pg.Client;
let ops: pg.Client;
let A: TeamSeed;
let ctx: ReturnType<typeof makeDb>;
let audit: AuditService;

beforeAll(async () => {
  td = await createTestDatabase('audit');
  admin = await connect(td.adminUrl);
  app = await connect(td.appUrl);
  ops = await connect(td.opsUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  ctx = makeDb(td.appUrl, 3);
  audit = new AuditService(ctx.db, new AuditRepository(ctx.db), new SideTransaction(ctx.db));
});
afterAll(async () => {
  await ctx?.prisma.onModuleDestroy();
  await app?.end();
  await ops?.end();
  await admin?.end();
  await td?.drop();
});

const asTeam = async (c: pg.Client, fn: () => Promise<unknown>) => {
  await c.query('BEGIN');
  try {
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [A.tenantId]);
    return await fn();
  } finally {
    await c.query('ROLLBACK');
  }
};
const insertRow = (tenant: string | null, meta = '{}') =>
  admin.query(`INSERT INTO audit_log (tenant_id, actor_kind, action, meta) VALUES ($1, 'system', 'auth.logout', $2) RETURNING id`, [tenant, meta]);

describe('append-only', () => {
  it.each([['app', () => app], ['evo_ops', () => ops]] as const)('UPDATE, DELETE e TRUNCATE falham como %s', async (_n, get) => {
    const c = get();
    for (const sql of [`UPDATE audit_log SET action = 'x'`, 'DELETE FROM audit_log', 'TRUNCATE audit_log']) {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [A.tenantId]);
      await expect(c.query(sql), `${_n}: ${sql}`).rejects.toThrow(/permission denied|só de acréscimo/);
      await c.query('ROLLBACK');
    }
    expect((await admin.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n).toBeGreaterThan(0);
  });

  it('o gatilho também barra UPDATE, DELETE e TRUNCATE de quem tem o privilégio (dono sem o papel de limpeza)', async () => {
    // evo_migrator é dono: UPDATE e TRUNCATE passam pelo privilégio, mas o gatilho recusa.
    await expect(admin.query(`UPDATE audit_log SET action = 'x'`)).rejects.toThrow(/só de acréscimo/);
    await expect(admin.query('TRUNCATE audit_log')).rejects.toThrow(/só de acréscimo/);
    await expect(admin.query('DELETE FROM audit_log')).rejects.toThrow(/só de acréscimo/);
  });

  // Prazo de 6 meses aprovado pelo dono (migração 030; antes eram 5 anos).
  it('DELETE de linha com menos de 6 meses falha mesmo como evo_migrator', async () => {
    const { rows } = await insertRow(A.tenantId);
    await expect(admin.query('DELETE FROM audit_log WHERE id = $1', [rows[0].id])).rejects.toThrow(/só de acréscimo/);
    await admin.query(`INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action) VALUES ($1, now() - interval '5 months 20 days', 'system', 'auth.logout')`, [A.tenantId]);
    await expect(admin.query(`DELETE FROM audit_log WHERE occurred_at < now() - interval '5 months'`)).rejects.toThrow(/só de acréscimo/);
  });

  it('DELETE de linha de 7 meses funciona como evo_migrator', async () => {
    const id = (await admin.query(`INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action) VALUES ($1, now() - interval '7 months', 'system', 'auth.logout') RETURNING id`, [A.tenantId])).rows[0].id;
    expect((await admin.query('DELETE FROM audit_log WHERE id = $1', [id])).rowCount).toBe(1);
  });

  it('um meta de 3 KB falha no CHECK', async () => {
    await expect(insertRow(A.tenantId, JSON.stringify({ lixo: 'x'.repeat(3000) }))).rejects.toThrow(/audit_log_meta_size_chk/);
  });

  it('app grava só na própria equipe; evo_ops grava só com tenant nulo', async () => {
    await asTeam(app, async () => {
      await app.query(`INSERT INTO audit_log (tenant_id, actor_kind, action) VALUES ($1, 'system', 'auth.logout')`, [A.tenantId]);
      await app.query('SAVEPOINT s');
      await expect(app.query(`INSERT INTO audit_log (tenant_id, actor_kind, action) VALUES ($1, 'system', 'auth.logout')`, [randomUUID()])).rejects.toThrow(/row-level security/);
    });
    await ops.query(`INSERT INTO audit_log (tenant_id, actor_kind, action) VALUES (NULL, 'operator', 'flag.change')`);
    await expect(ops.query(`INSERT INTO audit_log (tenant_id, actor_kind, action) VALUES ($1, 'operator', 'flag.change')`, [A.tenantId])).rejects.toThrow(/row-level security/);
  });
});

describe('o registro nasce na mesma transação da ação', () => {
  const count = async (action: string, marker: string) =>
    (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = $1 AND meta->>'sessionId' = $2`, [action, marker])).rows[0].n as number;

  it('transação desfeita leva a auditoria junto; transação confirmada a mantém', async () => {
    const undone = randomUUID();
    const kept = randomUUID();
    await ctx.db.asTenant(A.tenantId, () =>
      ctx.db.transaction(async () => { await audit.record('auth.logout', { meta: { sessionId: undone } }); throw new Error('desfaz'); }),
    ).catch(() => undefined);
    await ctx.db.asTenant(A.tenantId, () => ctx.db.transaction(() => audit.record('auth.logout', { meta: { sessionId: kept } })));
    expect(await count('auth.logout', undone)).toBe(0);
    expect(await count('auth.logout', kept)).toBe(1);
  });

  it('sem transação aberta, record lança erro de programa; meta com chave a mais também', async () => {
    await expect(ctx.db.asTenant(A.tenantId, () => audit.record('auth.logout', { meta: { sessionId: randomUUID() } }))).rejects.toThrow(/exige transação/);
    await expect(
      ctx.db.asTenant(A.tenantId, () => ctx.db.transaction(() => audit.record('auth.login', { meta: { client: 'web', sessionId: randomUUID(), email: 'a@exemplo.test' } }))),
    ).rejects.toThrow(/meta inválido/);
  });

  it('authz.denied sobrevive ao desfazer da transação principal (transação lateral)', async () => {
    const route = `/_teste/${randomUUID()}`;
    await ctx.db.asTenant(A.tenantId, () =>
      ctx.db.transaction(async () => {
        await audit.recordDenied({ rule: 'roles', method: 'GET', route });
        throw new Error('desfaz');
      }),
    ).catch(() => undefined);
    const n = await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'authz.denied' AND meta->>'route' = $1`, [route]);
    expect(n.rows[0].n).toBe(1);
  });
});
