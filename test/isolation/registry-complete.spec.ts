// O laço de isolamento só vale se o registro está completo. Aqui: toda tabela está no registro (ou isenta), toda tabela de equipe tem
// RLS e dado de exemplo nas duas equipes, e o próprio laço reprova (com uma tabela temporária) quando uma dessas coisas falta.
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
let prisma: PrismaService;
let db: Db;
let A: TeamSeed;
let B: TeamSeed;
const known = new Set([...tableRegistry.map((t) => t.name), ...exempt.map((e) => e.table)]);
const tenantTables = tableRegistry.filter((t) => t.scope !== 'G');

beforeAll(async () => {
  td = await createTestDatabase('regcomplete');
  admin = await connect(td.adminUrl);
  ({ prisma, db } = makeDb(td.appUrl, 3));
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
});
afterAll(async () => {
  await prisma?.onModuleDestroy();
  await admin?.end();
  await td?.drop();
});

const entry = (name: string, over: Partial<TableEntry> = {}): TableEntry => ({
  name, scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null, ...over,
});

describe('registro completo', () => {
  it('toda tabela do banco está no registro ou na lista de isentas (e nada isento fica fora do banco)', async () => {
    expect(await unregisteredTables(admin, known)).toEqual([]);
    const real = new Set((await admin.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.table_name as string));
    for (const t of known) expect(real.has(t), `tabela do registro que não existe: ${t}`).toBe(true);
  });

  it('toda tabela T e M tem ENABLE, FORCE e política', async () => {
    expect(await tablesWithoutRls(admin, tenantTables.map((t) => t.name))).toEqual([]);
  });

  it('toda tabela T e M tem dado de exemplo nas duas equipes (sem fixture o laço não prova nada)', async () => {
    const missing: string[] = [];
    for (const t of tenantTables) {
      for (const team of [A, B]) {
        const r = await admin.query(`SELECT count(*)::int AS n FROM "${t.name}" WHERE "${t.tenantCol}" = $1`, [team.tenantId]);
        if (r.rows[0].n < 1) missing.push(`${t.name} (${team === A ? 'A' : 'B'})`);
      }
    }
    expect(missing, `sem fixture: ${missing.join(', ')}`).toEqual([]);
  });

  it('isenções têm motivo e nenhuma tabela T/M está isenta', () => {
    for (const e of exempt) expect(e.reason.length).toBeGreaterThan(5);
    const registeredTenant = new Set(tenantTables.map((t) => t.name));
    // audit_log é a única tabela de equipe isenta do laço genérico, e tem bloco próprio em rls.generated.spec.ts.
    expect(exempt.filter((e) => registeredTenant.has(e.table)).map((e) => e.table)).toEqual(['audit_log']);
  });
});

describe('o laço reprova quando falta algo (tabela temporária criada no teste)', () => {
  it('tabela nova sem registro: reprovada com o nome', async () => {
    await admin.query('CREATE TABLE public.tabela_nova_sem_registro (id uuid PRIMARY KEY, tenant_id uuid NOT NULL)');
    try {
      expect(await unregisteredTables(admin, known)).toEqual(['tabela_nova_sem_registro']);
    } finally {
      await admin.query('DROP TABLE public.tabela_nova_sem_registro');
    }
  });

  it('tabela registrada sem RLS: reprovada, e o cruzamento enxerga a linha da outra equipe', async () => {
    await admin.query(`CREATE TABLE public.tabela_sem_rls (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL); GRANT SELECT, UPDATE, DELETE ON public.tabela_sem_rls TO app`);
    try {
      await admin.query('INSERT INTO public.tabela_sem_rls (tenant_id) VALUES ($1)', [A.tenantId]);
      expect(await tablesWithoutRls(admin, ['tabela_sem_rls'])).toEqual(['tabela_sem_rls']);
      const r = await crossTenantProblems(entry('tabela_sem_rls'), admin, db, A.tenantId);
      expect(r.problems.length).toBeGreaterThan(0);
    } finally {
      await admin.query('DROP TABLE public.tabela_sem_rls');
    }
  });

  it('tabela registrada com RLS e sem dado de exemplo: o laço reprova em vez de passar vazio', async () => {
    await admin.query(`CREATE TABLE public.tabela_sem_dado (id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id uuid NOT NULL); SELECT evo_enable_tenant_rls('public.tabela_sem_dado', 'crud')`);
    try {
      const r = await crossTenantProblems(entry('tabela_sem_dado'), admin, db, randomUUID());
      expect(r.problems).toEqual(['sem linha da equipe dona para testar']);
      const ok = await admin.query('INSERT INTO public.tabela_sem_dado (tenant_id) VALUES ($1)', [A.tenantId]);
      expect(ok.rowCount).toBe(1);
      expect((await crossTenantProblems(entry('tabela_sem_dado'), admin, db, A.tenantId)).problems).toEqual([]);
    } finally {
      await admin.query('DROP TABLE public.tabela_sem_dado');
    }
  });

  it('o laço usa tenantCol e pk do registro: com a coluna errada no registro ele reprova', async () => {
    await admin.query(`CREATE TABLE public.tabela_composta (a int, b int, equipe uuid NOT NULL, PRIMARY KEY (a, b)); SELECT evo_enable_tenant_rls('public.tabela_composta', 'crud', 'equipe')`);
    try {
      await admin.query('INSERT INTO public.tabela_composta VALUES (1, 2, $1)', [A.tenantId]);
      expect((await crossTenantProblems(entry('tabela_composta', { pk: ['a', 'b'], tenantCol: 'equipe' }), admin, db, A.tenantId)).problems).toEqual([]);
      await expect(crossTenantProblems(entry('tabela_composta', { pk: ['id'], tenantCol: 'tenant_id' }), admin, db, A.tenantId)).rejects.toThrow();
    } finally {
      await admin.query('DROP TABLE public.tabela_composta');
    }
  });
});
