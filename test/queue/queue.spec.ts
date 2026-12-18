// Plataforma de fila (T-6): enfileirar na transação, equipe do trabalho, carga fechada, varredura e parada limpa.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { currentContext } from '../../src/platform/tenancy/index.js';
import { JobPayloadSchema, SweepRegistry, SweepRunner, TenantJob, enqueueInTx } from '../../src/platform/queue/index.js';
import { buildWeeksWorld, createWeek, type WeeksWorld } from '../weeks/harness.js';

let w: WeeksWorld;
beforeAll(async () => { w = await buildWeeksWorld('queue'); });
afterAll(async () => { await w?.close(); });
const jobs = async (name = 'ai.week') => Number((await w.admin.query('SELECT count(*) AS n FROM pgboss.job WHERE name = $1', [name])).rows[0].n);
const payload = () => ({ tenantId: w.A.tenantId, objectId: randomUUID(), requestId: 'teste' });

describe('enfileirar na transação', () => {
  it('transação desfeita: o trabalho some junto', async () => {
    const before = await jobs();
    await expect(w.ai.db.asTenant(w.A.tenantId, () => w.ai.db.transaction(async () => {
      await enqueueInTx(w.boss.boss, w.ai.db.client(), 'ai.week', payload());
      throw new Error('desfaz');
    }))).rejects.toThrow('desfaz');
    expect(await jobs()).toBe(before);
  });
  it('transação confirmada: o trabalho existe e a carga tem só tenantId, objectId e requestId', async () => {
    const before = await jobs();
    const p = payload();
    await w.ai.db.asTenant(w.A.tenantId, () => w.ai.db.transaction(() => enqueueInTx(w.boss.boss, w.ai.db.client(), 'ai.week', p)));
    expect(await jobs()).toBe(before + 1);
    const row = (await w.admin.query("SELECT data FROM pgboss.job WHERE name = 'ai.week' AND data->>'objectId' = $1", [p.objectId])).rows[0];
    expect(Object.keys(row.data).sort()).toEqual(['objectId', 'requestId', 'tenantId']);
    await w.admin.query("DELETE FROM pgboss.job WHERE data->>'objectId' = $1", [p.objectId]);
  });
  it('criação de semana desfeita por regra de negócio não deixa trabalho', async () => {
    const before = await jobs();
    const r = await createWeek(w, { startDate: '2060-01-05', intent: 'pico', startedFrom: 'ai', restrictionConfirmed: true });
    expect(r.status).toBe(422);
    expect(await jobs()).toBe(before);
  });
});

describe('carga fechada', () => {
  it('campo a mais, id inválido e requestId grande demais são recusados', async () => {
    const ok = payload();
    expect(() => JobPayloadSchema.parse({ ...ok, name: 'Fulano' })).toThrow();
    expect(() => JobPayloadSchema.parse({ ...ok, objectId: 'x' })).toThrow();
    expect(() => JobPayloadSchema.parse({ ...ok, requestId: 'a'.repeat(65) })).toThrow();
    await expect(w.ai.db.asTenant(w.A.tenantId, () => w.ai.db.transaction(() => enqueueInTx(w.boss.boss, w.ai.db.client(), 'ai.week', { ...ok, email: 'x@exemplo.test' } as never)))).rejects.toThrow();
  });
});

describe('equipe do trabalho', () => {
  it('o trabalho enxerga só a equipe dele (RLS), com contexto e sem ator', async () => {
    let seen: { users: number; tenant: string | undefined; actor: unknown } | undefined;
    const run = TenantJob(w.ai.db, async () => {
      const n = Number((await w.ai.db.transaction(async () => w.ai.db.client().$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM users`))[0]!.n);
      seen = { users: n, tenant: currentContext()?.tenantId, actor: currentContext()?.actor };
    });
    await run([{ data: payload() }]);
    const total = Number((await w.admin.query('SELECT count(*) AS n FROM users WHERE tenant_id = $1', [w.A.tenantId])).rows[0].n);
    expect(seen).toEqual({ users: total, tenant: w.A.tenantId, actor: undefined });
    expect(total).toBeLessThan(Number((await w.admin.query('SELECT count(*) AS n FROM users')).rows[0].n));
  });
  it('carga inválida derruba o trabalho antes de qualquer acesso ao banco', async () => {
    await expect(TenantJob(w.ai.db, async () => { throw new Error('não deveria rodar'); })([{ data: { tenantId: 'x' } }])).rejects.toThrow();
  });
});

describe('varredura', () => {
  it('cada equipe roda sozinha: falha na A não impede a B, e o relatório conta a falha', async () => {
    const ran: string[] = [];
    w.ai.app.get(SweepRegistry).register('teste-isolamento', async (tenantId) => {
      if (tenantId === w.A.tenantId) throw new Error('falha só da A');
      ran.push(tenantId);
    });
    const r = await w.ai.app.get(SweepRunner).runAll();
    expect(r.failed).toBe(1);
    expect(ran).toContain(w.B.tenantId);
  });
  it('duas runAll ao mesmo tempo: a segunda sai sem rodar nada (trava de sessão) e o ciclo registra o tempo total', async () => {
    const runner = w.ai.app.get(SweepRunner);
    const calls: string[] = [];
    let entered!: () => void;
    const first = new Promise<void>((r) => { entered = r; });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let active = true;
    w.ai.app.get(SweepRegistry).register('teste-trava', async (tenantId) => {
      if (!active) return;
      calls.push(tenantId);
      if (calls.length === 1) { entered(); await held; }
    });
    const logs: string[] = [];
    const spy = vi.spyOn(Logger.prototype, 'log').mockImplementation((m: unknown) => { logs.push(String(m)); });
    try {
      const one = runner.runAll();
      await first;
      const two = await runner.runAll();
      expect(two).toEqual({ ran: 0, failed: 0, skipped: true });
      expect(calls).toHaveLength(1); // a segunda não chamou nenhuma função
      release();
      const r1 = await one;
      expect(r1.skipped).toBe(false);
      expect(calls).toEqual(expect.arrayContaining([w.A.tenantId, w.B.tenantId]));
      expect(logs.some((l) => /^SWEEP result=DONE ms=\d+ ran=\d+ failed=\d+ late=0$/.test(l))).toBe(true);
      expect((await runner.runAll()).skipped).toBe(false); // a trava saiu no fim
    } finally {
      active = false;
      release();
      spy.mockRestore();
    }
  });
  it('função que passa do prazo na equipe A: conta como falha, a B roda, e a trava só sai quando o trabalho atrasado termina', async () => {
    const runner = w.ai.app.get(SweepRunner);
    const old = runner.tenantDeadlineMs;
    const ran: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let active = true;
    w.ai.app.get(SweepRegistry).register('teste-prazo', async (tenantId) => {
      if (!active) return;
      if (tenantId === w.A.tenantId) await held;
      ran.push(tenantId);
    });
    runner.tenantDeadlineMs = 200;
    try {
      const r = await runner.runAll();
      expect(r.failed).toBeGreaterThanOrEqual(1);
      expect(ran).toContain(w.B.tenantId);
      expect((await runner.runAll()).skipped).toBe(true); // o trabalho atrasado da A ainda segura a trava
      active = false;
      release();
      await vi.waitFor(async () => { expect((await runner.runAll()).skipped).toBe(false); }, { timeout: 5000, interval: 100 });
    } finally {
      active = false;
      release();
      runner.tenantDeadlineMs = old;
    }
  });
  it('registro duplicado é recusado', () => {
    const reg = w.ai.app.get(SweepRegistry);
    expect(() => reg.register('ai-requests', async () => undefined)).toThrow();
  });
});

describe('parada limpa', () => {
  it('app.close() espera o trabalho em andamento terminar, grava o resultado e solta todas as conexões', async () => {
    const w2 = await buildWeeksWorld('queuestop');
    try {
      await w2.admin.query('DELETE FROM workout_sessions WHERE week_version_id IN (SELECT id FROM week_versions WHERE week_id = $1)', [w2.A.ids.weekId]); // as sessões do seed (HIST-ET-018) prendem a versão
      await w2.admin.query('DELETE FROM weeks WHERE id = $1', [w2.A.ids.weekId]);
      const r = await createWeek(w2, { startDate: '2061-01-05', intent: 'progredir', startedFrom: 'ai', restrictionConfirmed: true });
      expect(r.status).toBe(202);
      let release!: () => void;
      const gate = new Promise<void>((res) => { release = res; });
      let inCall = false;
      const orig = w2.ai.fake.generateWeek.bind(w2.ai.fake);
      w2.ai.fake.generateWeek = async (req, ctx) => { inCall = true; await gate; return orig(req, ctx); };
      const draining = w2.boss.drain('ai.week').catch(() => undefined);
      for (let i = 0; i < 100 && !inCall; i++) await new Promise((x) => setTimeout(x, 50));
      expect(inCall).toBe(true);
      let closed = false;
      const closing = w2.ai.close().then(() => { closed = true; });
      await new Promise((x) => setTimeout(x, 400));
      expect(closed).toBe(false); // parou de aceitar, mas espera o trabalho
      release();
      await closing;
      await draining;
      const row = (await w2.admin.query('SELECT status FROM ai_requests WHERE id = $1', [r.body.aiRequestId])).rows[0];
      expect(row.status).toBe('succeeded');
      expect(Number((await w2.admin.query('SELECT count(*) AS n FROM week_days WHERE version_id = $1', [r.body.versionId])).rows[0].n)).toBeGreaterThan(0);
      const left = Number((await w2.admin.query("SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND usename IN ('app', 'evo_ops')")).rows[0].n);
      expect(left).toBe(0);
    } finally {
      await w2.admin.end();
      await w2.td.drop(); // falha se sobrou conexão aberta
    }
  });
});
