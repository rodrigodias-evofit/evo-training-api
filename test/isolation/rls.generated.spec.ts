import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/platform/db/db.js';
import type { PrismaService } from '../../src/platform/db/prisma.service.js';
import { tableRegistry, type TableEntry } from '../../src/platform/db/table-registry.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { makeDb } from '../support/tenant-db.js';
import { crossTenantProblems, tablesWithoutRls, unregisteredTables } from './cross-tenant.js';
import { exempt } from './isolation.exempt.js';

let td: TestDatabase;
let admin: pg.Client;
let app: pg.Client;
let prisma: PrismaService;
let db: Db;
let teamA: TeamSeed;
let teamB: TeamSeed;
const known = new Set([...tableRegistry.map((t) => t.name), ...exempt.map((e) => e.table)]);

beforeAll(async () => {
  td = await createTestDatabase('rlsgen');
  admin = await connect(td.adminUrl);
  app = await connect(td.appUrl);
  ({ prisma, db } = makeDb(td.appUrl, 3));
  ({ teamA, teamB } = await seedFull(td.adminUrl));
});
afterAll(async () => {
  await prisma?.onModuleDestroy();
  await app?.end();
  await admin?.end();
  await td?.drop();
});

describe('papéis e registro', () => {
  it('papel app: sem superusuário e sem BYPASSRLS', async () => {
    const r = await app.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    expect(r.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('evo_migrator tem BYPASSRLS sem superusuário; evo_ops não tem BYPASSRLS', async () => {
    const r = await admin.query(
      `SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname IN ('evo_migrator','app','evo_ops') ORDER BY 1`,
    );
    expect(r.rows).toEqual([
      { rolname: 'app', rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false },
      { rolname: 'evo_migrator', rolsuper: false, rolbypassrls: true, rolcreatedb: true, rolcreaterole: false },
      { rolname: 'evo_ops', rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false },
    ]);
  });

  it('app tem os três tempos-limite do papel', async () => {
    const r = await admin.query(
      `SELECT unnest(setconfig) AS cfg FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = 'app' AND s.setdatabase = 0`,
    );
    const cfg = r.rows.map((x) => x.cfg as string).sort();
    expect(cfg).toEqual(['idle_in_transaction_session_timeout=15s', 'lock_timeout=3s', 'statement_timeout=10s']);
    const live = await app.query(`SELECT current_setting('statement_timeout') s, current_setting('lock_timeout') l, current_setting('idle_in_transaction_session_timeout') i`);
    expect(live.rows[0]).toEqual({ s: '10s', l: '3s', i: '15s' });
  });

  it('toda tabela de public está no registro ou na lista de exceções', async () => {
    const unknown = await unregisteredTables(admin, known);
    expect(unknown, `tabela fora do registro: ${unknown.join(', ')}`).toEqual([]);
  });

  it('reprova (citando o nome) uma tabela nova em public sem registro', async () => {
    await admin.query('CREATE TABLE public.tabela_sem_registro (id int PRIMARY KEY)');
    const unknown = await unregisteredTables(admin, known);
    expect(unknown).toEqual(['tabela_sem_registro']);
    await admin.query('DROP TABLE public.tabela_sem_registro');
    expect(await unregisteredTables(admin, known)).toEqual([]);
  });

  it('toda tabela T e M tem ENABLE, FORCE e política', async () => {
    const names = tableRegistry.filter((t) => t.scope !== 'G').map((t) => t.name);
    expect(await tablesWithoutRls(admin, names)).toEqual([]);
  });

  it('detecta tabela com tenant_id sem política, e aprova a que usa evo_enable_tenant_rls', async () => {
    await admin.query(`
      CREATE SCHEMA IF NOT EXISTS probe; GRANT USAGE ON SCHEMA probe TO app;
      CREATE TABLE probe.sem_politica (id int PRIMARY KEY, tenant_id uuid NOT NULL);
      CREATE TABLE probe.com_politica (id int PRIMARY KEY, tenant_id uuid NOT NULL);
      SELECT evo_enable_tenant_rls('probe.com_politica', 'crud');
    `);
    expect(await tablesWithoutRls(admin, ['probe.sem_politica', 'probe.com_politica'])).toEqual(['probe.sem_politica']);
    await admin.query(`ALTER TABLE probe.com_politica NO FORCE ROW LEVEL SECURITY`);
    expect(await tablesWithoutRls(admin, ['probe.com_politica'])).toEqual(['probe.com_politica']);
  });
});

describe('cruzamento entre equipes, guiado por tenantCol, pk e mode', () => {
  const owner = randomUUID();
  const entry = (name: string, mode: TableEntry['mode'], pk: string[], tenantCol: string): TableEntry => ({
    name, scope: 'T', health: false, tenantCol, pk, mode, athleteColumn: null, exporter: null, eraser: null,
  });

  it('crud, com chave composta e coluna de equipe de outro nome', async () => {
    await admin.query(`
      CREATE TABLE probe.crud_t (a int, b int, team uuid NOT NULL, PRIMARY KEY (a, b));
      SELECT evo_enable_tenant_rls('probe.crud_t', 'crud', 'team');
    `);
    await admin.query('INSERT INTO probe.crud_t VALUES (1, 2, $1)', [owner]);
    const r = await crossTenantProblems(entry('probe.crud_t', 'crud', ['a', 'b'], 'team'), admin, db, owner);
    expect(r.problems).toEqual([]);
  });

  it('append: UPDATE e DELETE cruzados dão 0 linhas ou 42501', async () => {
    await admin.query(`
      CREATE TABLE probe.app_t (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL);
      SELECT evo_enable_tenant_rls('probe.app_t', 'append');
    `);
    await admin.query('INSERT INTO probe.app_t (tenant_id) VALUES ($1)', [owner]);
    const r = await crossTenantProblems(entry('probe.app_t', 'append', ['id'], 'tenant_id'), admin, db, owner);
    expect(r.problems).toEqual([]);
  });

  it('read: idem', async () => {
    await admin.query(`
      CREATE TABLE probe.read_t (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL);
      SELECT evo_enable_tenant_rls('probe.read_t', 'read');
    `);
    await admin.query('INSERT INTO probe.read_t (tenant_id) VALUES ($1)', [owner]);
    const r = await crossTenantProblems(entry('probe.read_t', 'read', ['id'], 'tenant_id'), admin, db, owner);
    expect(r.problems).toEqual([]);
  });

  it('reprova quando a proteção falta (política sem FORCE e dono com acesso)', async () => {
    // Tabela crud sem política nenhuma e com GRANT amplo: o SELECT cruzado enxerga a linha.
    await admin.query(`
      CREATE TABLE probe.aberta (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL);
      GRANT SELECT, UPDATE, DELETE ON probe.aberta TO app;
    `);
    await admin.query('INSERT INTO probe.aberta (tenant_id) VALUES ($1)', [owner]);
    const r = await crossTenantProblems(entry('probe.aberta', 'crud', ['id'], 'tenant_id'), admin, db, owner);
    expect(r.problems.length).toBeGreaterThan(0);
  });

  // Cenário das equipes A e B (seedFull): uma ou mais linhas por tabela T e M do registro.
  it.each(tableRegistry.filter((t) => t.scope !== 'G').map((t) => [t.name, t] as const))(
    '%s: nenhuma linha cruza entre equipes',
    async (_name, entry) => {
      for (const owner of [teamA.tenantId, teamB.tenantId]) {
        const r = await crossTenantProblems(entry, admin, db, owner);
        expect(r.problems, `${entry.name}: ${r.problems.join('; ')}`).toEqual([]);
      }
    },
  );

  it('o usuário da equipe A não lê users, sessions nem audit_log da equipe B (e o contrário)', async () => {
    for (const [mine, theirs] of [[teamA, teamB], [teamB, teamA]] as const) {
      for (const t of ['users', 'sessions', 'audit_log', 'terms_acceptances', 'teams']) {
        const col = t === 'teams' ? 'id' : 'tenant_id';
        const own = await db.asTenant(mine.tenantId, () => db.transaction(() => db.client().$queryRawUnsafe<unknown[]>(`SELECT 1 FROM ${t}`)));
        expect(own.length, `${t} da própria equipe`).toBeGreaterThan(0);
        const leaked = await db.asTenant(mine.tenantId, () =>
          db.transaction(() => db.client().$queryRawUnsafe<unknown[]>(`SELECT 1 FROM ${t} WHERE ${col} = $1::uuid`, theirs.tenantId)));
        expect(leaked, `${t} da outra equipe`).toEqual([]);
      }
    }
  });
});

describe('audit_log (política própria)', () => {
  it('como app: UPDATE, DELETE e TRUNCATE falham (privilégio ou gatilho)', async () => {
    await expect(app.query('UPDATE audit_log SET action = action')).rejects.toMatchObject({ code: '42501' });
    await expect(app.query('DELETE FROM audit_log')).rejects.toMatchObject({ code: '42501' });
    await expect(app.query('TRUNCATE audit_log')).rejects.toMatchObject({ code: '42501' });
  });

  it('a equipe B não lê linhas da A e a A lê as próprias; sem contexto devolve 0', async () => {
    const ctx = async (tenant: string | null, sql: string, params: unknown[] = []) => {
      await app.query('BEGIN');
      try {
        await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant ?? '']);
        return (await app.query(sql, params)).rows;
      } finally {
        await app.query('ROLLBACK');
      }
    };
    expect((await ctx(teamB.tenantId, 'SELECT 1 FROM audit_log WHERE tenant_id = $1', [teamA.tenantId]))).toHaveLength(0);
    expect((await ctx(teamA.tenantId, 'SELECT 1 FROM audit_log WHERE tenant_id = $1', [teamA.tenantId])).length).toBeGreaterThan(0);
    expect(await ctx(null, 'SELECT 1 FROM audit_log')).toHaveLength(0);
  });

  it('INSERT com o tenant_id da outra equipe falha com 42501, e com o da própria passa', async () => {
    await app.query('BEGIN');
    try {
      await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [teamB.tenantId]);
      await app.query('SAVEPOINT s');
      await expect(
        app.query(`INSERT INTO audit_log (tenant_id, actor_kind, action, meta) VALUES ($1, 'system', 'auth.logout', '{"sessionId":"00000000-0000-4000-8000-000000000000"}')`, [teamA.tenantId]),
      ).rejects.toMatchObject({ code: '42501' });
      await app.query('ROLLBACK TO s');
      const own = await app.query(`INSERT INTO audit_log (tenant_id, actor_kind, action, meta) VALUES ($1, 'system', 'auth.logout', '{"sessionId":"00000000-0000-4000-8000-000000000000"}')`, [teamB.tenantId]);
      expect(own.rowCount).toBe(1);
    } finally {
      await app.query('ROLLBACK');
    }
  });
});

describe('tabelas globais (G): o app só lê', () => {
  it.each(tableRegistry.filter((t) => t.scope === 'G' && t.mode === 'read').map((t) => [t.name] as const))('%s: sem INSERT, UPDATE nem DELETE para app', async (name) => {
    const g = await admin.query(`SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = $1 AND grantee = 'app'`, [name]);
    const types = g.rows.map((r) => r.privilege_type as string);
    expect(types.filter((x) => ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'].includes(x))).toEqual([]);
  });
});
