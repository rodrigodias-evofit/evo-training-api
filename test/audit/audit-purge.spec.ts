// HIST-ET-007: audit:purge. Mínimo de 5 anos no comando; o gatilho deixa o evo_migrator apagar linha com mais de 6 meses (migração 030).
// Auditoria final: sem --confirm o comando só conta; com --confirm apaga e grava `audit.purge` (operador, tenant_id nulo).
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditPurge } from '../../src/cli/audit-purge.js';
import { commands } from '../../src/cli/commands.js';
import { AuditService } from '../../src/modules/audit/index.js';
import { AuditRepository } from '../../src/modules/audit/infra/audit.repository.js';
import { SideTransaction } from '../../src/platform/db/index.js';
import { connect, createGlobalRoleClient, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { makeDb } from '../support/tenant-db.js';

let td: TestDatabase;
let admin: pg.Client;
let ctx: ReturnType<typeof makeDb>;
let audit: AuditService;
let A: TeamSeed;

beforeAll(async () => {
  td = await createTestDatabase('auditpurge');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  ctx = makeDb(td.adminUrl, 3, td.opsUrl); // o comando roda como evo_migrator; a linha de auditoria sai pelo evo_ops
  audit = new AuditService(ctx.db, new AuditRepository(ctx.db), new SideTransaction(ctx.db));
});
afterAll(async () => {
  await ctx?.prisma.onModuleDestroy();
  await admin?.end();
  await td?.drop();
});

async function insert(daysAgo: number, n: number, label: string): Promise<void> {
  await admin.query(
    `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, meta)
     SELECT $1, now() - make_interval(days => $2), 'system', 'auth.password_reset', jsonb_build_object('phase', 'requested') FROM generate_series(1, $3)`,
    [A.tenantId, daysAgo, n],
  );
  void label;
}
const total = async () => (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action <> 'audit.purge'`)).rows[0].n as number;
const purgeRows = async () =>
  (await admin.query(`SELECT tenant_id, actor_kind, actor_user_id, subject_user_id, meta FROM audit_log WHERE action = 'audit.purge' ORDER BY occurred_at, id`)).rows;

async function run(args: string[], db = ctx.db): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((m: string) => void out.push(m));
  const bad = vi.spyOn(console, 'error').mockImplementation((m: string) => void err.push(m));
  try {
    const code = await commands.find((c) => c.name === 'audit:purge')!.run(args, { get: (t: unknown) => (t === AuditService ? audit : db) } as never);
    return { code, out, err };
  } finally {
    log.mockRestore();
    bad.mockRestore();
  }
}

describe('audit:purge', () => {
  it('está registrado com o papel migrator', () => {
    expect(auditPurge.role).toBe('migrator');
    expect(commands.map((c) => c.name)).toContain('audit:purge');
  });

  it('10 linhas de 2.000 dias, 5 de 1.000 e 5 de hoje: sem --confirm (e com --dry-run) só conta; com --confirm apaga 10 e registra', async () => {
    await insert(2000, 10, 'velhas');
    await insert(1000, 5, 'meio');
    await insert(0, 5, 'hoje');
    const before = await total();
    const msg = 'Apagaria 10 linhas. Nada foi apagado. Para apagar, repita com --confirm.';
    for (const args of [['--older-than-days', '1825'], ['--older-than-days', '1825', '--dry-run'], ['--older-than-days', '1825', '--confirm', '--dry-run']]) {
      const dry = await run(args);
      expect([args, dry.code, dry.out]).toEqual([args, 0, [msg]]);
    }
    expect(await total()).toBe(before);
    expect(await purgeRows()).toEqual([]); // contar não grava nada
    const real = await run(['--older-than-days', '1825', '--confirm']);
    expect([real.code, real.out]).toEqual([0, ['Apagou 10 linhas.']]);
    expect(await total()).toBe(before - 10);
    expect((await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE occurred_at < now() - interval '1500 days'`)).rows[0].n).toBe(0);
    // linha de operador, sem equipe e sem pessoa: só os dias de corte e a quantidade
    expect(await purgeRows()).toEqual([
      { tenant_id: null, actor_kind: 'operator', actor_user_id: null, subject_user_id: null, meta: { olderThanDays: 1825, deleted: 10 } },
    ]);
  });

  it('sem o papel evo_ops (OPS_DATABASE_URL) --confirm para antes de apagar', async () => {
    await insert(2000, 2, 'velhas');
    const before = await total();
    const purgesBefore = (await purgeRows()).length;
    const noOps = makeDb(td.adminUrl, 2);
    try {
      await expect(run(['--older-than-days', '1825', '--confirm'], noOps.db)).rejects.toMatchObject({ code: 'GLOBAL_CONTEXT_UNAVAILABLE' });
    } finally {
      await noOps.prisma.onModuleDestroy();
    }
    expect(await total()).toBe(before);
    expect((await purgeRows()).length).toBe(purgesBefore);
    await run(['--older-than-days', '1825', '--confirm']);
  });

  it('valor abaixo de 1825 sai com 2, sem tocar no banco; entrada inválida também sai com 2', async () => {
    await insert(2000, 3, 'velhas');
    const before = await total();
    const low = await run(['--older-than-days', '30']);
    expect([low.code, low.err]).toEqual([2, ['O mínimo é 1825 dias (5 anos).']]);
    expect((await run(['--older-than-days', '1824'])).code).toBe(2);
    for (const args of [[], ['--dry-run'], ['--older-than-days', '1825abc'], ['--older-than-days', '-5'], ['--older-than-days', '36501'], ['--older-than-days', '1825', '--x']]) {
      expect([args, (await run(args)).code]).toEqual([args, 2]);
    }
    expect(await total()).toBe(before);
    await run(['--older-than-days', '1825', '--confirm']);
  });

  it('as linhas entre 1.825 dias e o corte de 5 anos do gatilho ficam, sem erro (ano bissexto)', async () => {
    const gap = await admin.query(`SELECT (now() - interval '5 years') < (now() - make_interval(days => 1825)) AS has_gap`);
    if (!gap.rows[0].has_gap) return; // sem ano bissexto na janela: os dois cortes coincidem
    await admin.query(
      `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, meta)
       VALUES ($1, (now() - interval '5 years') + ((now() - make_interval(days => 1825)) - (now() - interval '5 years')) / 2, 'system', 'auth.password_reset', '{"phase":"requested"}')`,
      [A.tenantId],
    );
    const before = await total();
    const r = await run(['--older-than-days', '1825', '--confirm']);
    expect([r.code, r.out]).toEqual([0, ['Apagou 0 linhas.']]);
    expect(await total()).toBe(before);
  });

  it('apaga em mais de um lote', async () => {
    await insert(2500, 5200, 'lotes');
    const r = await run(['--older-than-days', '1825', '--confirm']);
    expect(r.out).toEqual(['Apagou 5200 linhas.']);
    expect((await purgeRows()).at(-1).meta).toEqual({ olderThanDays: 1825, deleted: 5200 });
  });
});

describe('quem pode apagar audit_log', () => {
  it('app e evo_ops não apagam nenhuma linha (nem atualizam)', async () => {
    await insert(2000, 1, 'velha');
    const app = await connect(td.appUrl);
    const ops = await createGlobalRoleClient(td);
    try {
      for (const c of [app, ops]) {
        await expect(c.query('DELETE FROM audit_log')).rejects.toMatchObject({ code: '42501' });
        await expect(c.query(`UPDATE audit_log SET action = action`)).rejects.toMatchObject({ code: '42501' });
        await expect(c.query('TRUNCATE audit_log')).rejects.toMatchObject({ code: '42501' });
      }
    } finally {
      await app.end();
      await ops.end();
    }
  });

  it('evo_migrator: linha de 100 dias é barrada pelo gatilho; a de 200 dias passa (prazo de 6 meses, migração 030)', async () => {
    await insert(100, 1, 'nova');
    await insert(200, 1, 'velha');
    const young = await admin.query(`SELECT id FROM audit_log WHERE occurred_at < now() - interval '90 days' AND occurred_at > now() - interval '110 days' LIMIT 1`);
    await expect(admin.query('DELETE FROM audit_log WHERE id = $1', [young.rows[0].id])).rejects.toMatchObject({ code: '42501' });
    const old = await admin.query(`SELECT id FROM audit_log WHERE occurred_at < now() - interval '190 days' LIMIT 1`);
    const del = await admin.query('DELETE FROM audit_log WHERE id = $1', [old.rows[0].id]);
    expect(del.rowCount).toBe(1);
  });
});
