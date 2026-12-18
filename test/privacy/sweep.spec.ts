// HIST-ET-027, critérios 3 e 13: limpeza periódica (privacy.exports, privacy.erasures, privacy.expired).
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrivacySweep } from '../../src/modules/privacy/app/sweep.service.js';
import { Db } from '../../src/platform/db/index.js';
import { BossService, SweepRegistry, SweepRunner } from '../../src/platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../src/platform/storage/index.js';
import { asTenant, buildPrivacyWorld, person, requestExport, type PrivacyWorld } from './support.js';

let w: PrivacyWorld;
let sweep: PrivacySweep;
const run = (fn: 'exports_' | 'erasures' | 'expired', tenantId = w.A.tenantId) => asTenant(w, tenantId, () => sweep[fn]());
const n = async (sql: string, args: unknown[] = []): Promise<number> => Number((await w.admin.query(sql, args)).rows[0].n);
const exportRow = async (id: string) => (await w.admin.query('SELECT status, requeues, storage_key, failure_code FROM export_requests WHERE id = $1', [id])).rows[0];
const jobsFor = (q: string, id: string) => n(`SELECT count(*) AS n FROM pgboss.job WHERE name = $1 AND data ->> 'objectId' = $2`, [q, id]);

beforeAll(async () => {
  w = await buildPrivacyWorld('privsweep');
  sweep = w.app.get(PrivacySweep);
}, 120_000);
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); w.clock.offsetMs = 0; });

describe('registro das três funções', () => {
  it('privacy.exports, privacy.erasures e privacy.expired estão no SweepRegistry', () => {
    const names = w.app.get(SweepRegistry).entries().map(([name]) => name);
    expect(names).toEqual(expect.arrayContaining(['privacy.exports', 'privacy.erasures', 'privacy.expired']));
  });
});

describe('exportações (critérios 3 e 13)', () => {
  it('depois de 48 h o objeto sai fora de transação e só então a linha vai a deleted; rodar de novo não falha', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const id = (await requestExport(w, p.token)).body.exportId as string;
    await w.boss.drain('privacy.export');
    const key = (await exportRow(id)).storage_key as string;
    expect(await w.store.exists(key)).toBe(true);
    await run('exports_');
    expect((await exportRow(id)).status).toBe('ready'); // ainda dentro das 48 h
    const store = w.app.get<ObjectStore>(OBJECT_STORE);
    const db = w.app.get(Db);
    const order: string[] = [];
    const del = store.delete.bind(store);
    vi.spyOn(store, 'delete').mockImplementation(async (k) => {
      order.push(`delete:${db.hasTransaction()}:${(await exportRow(id)).status}`);
      await del(k);
    });
    w.clock.offsetMs = 48 * 3600_000 + 60_000;
    await run('exports_');
    expect(order).toEqual(['delete:false:ready']);
    expect(await exportRow(id)).toMatchObject({ status: 'deleted', storage_key: null });
    expect(await w.store.exists(key)).toBe(false);
    await run('exports_');
    expect((await exportRow(id)).status).toBe('deleted');
  }, 60_000);

  it('queued há 121 minutos volta à fila (requeues = 1) e termina ready; depois de 3 voltas vira failed com STUCK', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const id = randomUUID();
    await w.admin.query(`INSERT INTO export_requests (id, tenant_id, user_id, status, updated_at) VALUES ($1, $2, $3, 'queued', now() - interval '121 minutes')`, [id, p.t.tenantId, p.id]);
    await run('exports_');
    expect(await exportRow(id)).toMatchObject({ status: 'queued', requeues: 1 });
    expect(await jobsFor('privacy.export', id)).toBe(1);
    await w.boss.drain('privacy.export');
    expect((await exportRow(id)).status).toBe('ready');
    const id2 = randomUUID();
    await w.admin.query(`INSERT INTO export_requests (id, tenant_id, user_id, status, requeues, updated_at) VALUES ($1, $2, $3, 'running', 3, now() - interval '3 hours')`, [id2, p.t.tenantId, p.id]);
    await run('exports_');
    expect(await exportRow(id2)).toMatchObject({ status: 'failed', failure_code: 'STUCK', requeues: 3 });
    expect(await jobsFor('privacy.export', id2)).toBe(0);
  }, 60_000);

  it('o reenfileiramento usa a transação: com a fila falhando, nada muda e não sobra trabalho', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const id = randomUUID();
    await w.admin.query(`INSERT INTO export_requests (id, tenant_id, user_id, status, updated_at) VALUES ($1, $2, $3, 'queued', now() - interval '3 hours')`, [id, p.t.tenantId, p.id]);
    vi.spyOn(w.app.get(BossService), 'enqueue').mockRejectedValueOnce(new Error('fila indisponível no teste'));
    await expect(run('exports_')).rejects.toThrow('fila indisponível');
    expect(await exportRow(id)).toMatchObject({ status: 'queued', requeues: 0 });
    expect(await jobsFor('privacy.export', id)).toBe(0);
    await w.admin.query(`UPDATE export_requests SET status = 'failed' WHERE id = $1`, [id]);
  });
});

describe('apagamentos (critério 13)', () => {
  it('pedido parado há 31 minutos volta à fila; o de 10 minutos não', async () => {
    const a = await person(w);
    const b = await person(w);
    const old = (await w.admin.query(`INSERT INTO deletion_requests (tenant_id, user_id, status, updated_at) VALUES ($1, $2, 'running', now() - interval '31 minutes') RETURNING id`, [a.t.tenantId, a.id])).rows[0].id;
    const fresh = (await w.admin.query(`INSERT INTO deletion_requests (tenant_id, user_id, status, updated_at) VALUES ($1, $2, 'queued', now() - interval '10 minutes') RETURNING id`, [b.t.tenantId, b.id])).rows[0].id;
    await run('erasures');
    expect(await jobsFor('privacy.erase', old)).toBe(1);
    expect(await jobsFor('privacy.erase', fresh)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM deletion_requests WHERE id = $1 AND updated_at > now() - interval '1 minute'`, [old])).toBe(1);
    await w.admin.query(`UPDATE deletion_requests SET status = 'done' WHERE id = ANY($1::uuid[])`, [[old, fresh]]);
    await w.admin.query(`DELETE FROM pgboss.job WHERE name = 'privacy.erase'`);
  });
});

describe('vencidos (critério 13)', () => {
  it('apaga tokens, sessões, chaves e pedidos de IA vencidos; mantém os recentes e os pedidos de IA referenciados; rodar duas vezes não falha', async () => {
    const t = w.A;
    const c = w.admin;
    const p = await person(w);
    const hash = () => Buffer.from(randomUUID());
    const reset = async (age: string) => (await c.query(`INSERT INTO password_resets (tenant_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() - $4::interval) RETURNING id`, [t.tenantId, p.id, hash(), age])).rows[0].id;
    const invite = async (age: string) => (await c.query(`INSERT INTO invites (tenant_id, email, is_athlete, token_hash, expires_at) VALUES ($1, $2, true, $3, now() - $4::interval) RETURNING id`, [t.tenantId, `${randomUUID()}@exemplo.test`, hash(), age])).rows[0].id;
    const sess = async (revoked: string | null, expires: string) => (await c.query(
      `INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at, revoked_at) VALUES ($1, $2, $3, 'web', now() - $4::interval, CASE WHEN $5::text IS NULL THEN NULL ELSE now() - $5::interval END) RETURNING id`,
      [t.tenantId, p.id, hash(), expires, revoked],
    )).rows[0].id;
    const idem = async (age: string) => (await c.query(
      `INSERT INTO idempotency_keys (tenant_id, user_id, key, request_hash, state, expires_at, created_at) VALUES ($1, $2, $3, $4, 'done', now(), now() - $5::interval) RETURNING key`,
      [t.tenantId, p.id, randomUUID(), hash(), age],
    )).rows[0].key;
    const ai = async (age: string) => (await c.query(
      `INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, period, created_at) VALUES ($1, 'week', $2, $3, 'failed', 0, '2000-01', now() - $4::interval) RETURNING id`,
      [t.tenantId, t.coachId, p.id, age],
    )).rows[0].id;
    const gone = { reset: await reset('8 days'), invite: await invite('8 days'), sessRevoked: await sess('91 days', '-1 day'), sessExpired: await sess(null, '91 days'), idem: await idem('49 hours'), ai: await ai('14 months') };
    const kept = { reset: await reset('2 days'), invite: await invite('2 days'), sessRevoked: await sess('10 days', '-1 day'), idem: await idem('2 hours'), ai: await ai('12 months') };
    // 14 meses, referenciado por meal_analyses (o do seed) e por week_versions (versão rascunho nova): fica.
    await c.query(`UPDATE ai_requests SET created_at = now() - interval '14 months' WHERE id = $1`, [t.ids.mealAiRequestId]);
    const aiWeek = await ai('14 months');
    const week = (await c.query(`INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, '2027-09-06') RETURNING id`, [t.tenantId, p.id, t.coachId])).rows[0].id;
    await c.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, ai_request_id) VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'ai', 'empty', 'method-v1', $3, $4)`,
      [t.tenantId, week, t.coachId, aiWeek],
    );
    await run('expired');
    await run('expired');
    const has = async (table: string, col: string, id: string) => n(`SELECT count(*) AS n FROM ${table} WHERE ${col} = $1`, [id]);
    expect([await has('password_resets', 'id', gone.reset), await has('invites', 'id', gone.invite), await has('sessions', 'id', gone.sessRevoked),
      await has('sessions', 'id', gone.sessExpired), await has('idempotency_keys', 'key', gone.idem), await has('ai_requests', 'id', gone.ai)]).toEqual([0, 0, 0, 0, 0, 0]);
    expect([await has('password_resets', 'id', kept.reset), await has('invites', 'id', kept.invite), await has('sessions', 'id', kept.sessRevoked),
      await has('idempotency_keys', 'key', kept.idem), await has('ai_requests', 'id', kept.ai)]).toEqual([1, 1, 1, 1, 1]);
    expect(await has('ai_requests', 'id', t.ids.mealAiRequestId!)).toBe(1);
    expect(await has('ai_requests', 'id', aiWeek)).toBe(1);
    expect(await n(`SELECT count(*) AS n FROM sessions WHERE id = $1`, [p.sessionId])).toBe(1);
    // A equipe B não é tocada pela função da equipe A.
    expect(await n('SELECT count(*) AS n FROM password_resets WHERE tenant_id = $1', [w.B.tenantId])).toBe(1);
  });
});

describe('equipe desativada', () => {
  it('exportação vencida de equipe suspended: runAll marca deleted e remove o objeto; as varreduras que não são privacy.* não rodam nela', async () => {
    const p = await person(w, { t: w.B, consents: ['health_diary'] });
    const id = (await requestExport(w, p.token)).body.exportId as string;
    await w.boss.drain('privacy.export');
    const key = (await exportRow(id)).storage_key as string;
    expect(await w.store.exists(key)).toBe(true);
    const seen: string[] = [];
    let active = true;
    w.app.get(SweepRegistry).register('teste-equipe-ativa', async (tenantId) => { if (active) seen.push(tenantId); });
    await w.admin.query(`UPDATE teams SET status = 'suspended' WHERE id = $1`, [w.B.tenantId]);
    try {
      w.clock.offsetMs = 48 * 3600_000 + 60_000;
      const r = await w.app.get(SweepRunner).runAll();
      expect(r.skipped).toBe(false);
      expect(await exportRow(id)).toMatchObject({ status: 'deleted', storage_key: null });
      expect(await w.store.exists(key)).toBe(false);
      expect(seen).toContain(w.A.tenantId);
      expect(seen).not.toContain(w.B.tenantId);
    } finally {
      active = false;
      await w.admin.query(`UPDATE teams SET status = 'active' WHERE id = $1`, [w.B.tenantId]);
    }
  }, 60_000);
});
