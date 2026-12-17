// HIST-ET-017, critério 1: a tabela pdf_artifacts tem as travas e a RLS isola as equipes.
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let app: pg.Client;
let A: TeamSeed;
let B: TeamSeed;
beforeAll(async () => {
  td = await createTestDatabase('pdfconstr');
  admin = await connect(td.adminUrl);
  app = await connect(td.appUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
});
afterAll(async () => { await app?.end(); await admin?.end(); await td?.drop(); });

const ins = (t: TeamSeed, over: Record<string, unknown> = {}, version: string | undefined = t.ids.weekVersionId) => {
  const cols: Record<string, unknown> = { tenant_id: t.tenantId, kind: 'week', week_version_id: version, status: 'pending', ...over };
  const keys = Object.keys(cols);
  return admin.query(`INSERT INTO pdf_artifacts (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(cols));
};
const code = async (p: Promise<unknown>): Promise<string> => { try { await p; return 'ok'; } catch (e) { return `${(e as { code?: string }).code}:${(e as { constraint?: string }).constraint ?? ''}`; } };

describe('travas', () => {
  it('linha sem versão é recusada (pdf_artifacts_target_check)', async () => {
    expect(await code(ins(A, { week_version_id: null }))).toBe('23514:pdf_artifacts_target_check');
  });
  it('estado e tipo fora da lista são recusados', async () => {
    expect(await code(ins(A, { status: 'queued' }))).toBe('23514:pdf_artifacts_status_check');
    expect(await code(ins(A, { kind: 'video' }))).toBe('23514:pdf_artifacts_kind_check');
    for (const s of ['pending', 'rendering', 'ready', 'qa_failed', 'failed']) expect(await code(ins(A, { status: s }))).toBe('ok');
  });
  it('a versão de outra equipe é recusada (chave composta com a equipe)', async () => {
    expect(await code(ins(A, {}, B.ids.weekVersionId))).toBe('23503:pdf_artifacts_version_fkey');
  });
  it('apagar a versão leva os artefatos junto (ON DELETE CASCADE) e updated_at anda no UPDATE', async () => {
    const id = (await ins(A)).rows[0].id as string;
    const before = (await admin.query('SELECT updated_at FROM pdf_artifacts WHERE id = $1', [id])).rows[0].updated_at as Date;
    await new Promise((r) => setTimeout(r, 5));
    await admin.query("UPDATE pdf_artifacts SET status = 'rendering' WHERE id = $1", [id]);
    expect(((await admin.query('SELECT updated_at FROM pdf_artifacts WHERE id = $1', [id])).rows[0].updated_at as Date).getTime()).toBeGreaterThan(before.getTime());
    const week = (await admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [A.tenantId, A.athleteId, A.coachId, '2040-01-01'])).rows[0].id as string;
    const ver = (await admin.query(
      "INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by) VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'm', $3) RETURNING id",
      [A.tenantId, week, A.coachId],
    )).rows[0].id as string;
    const art = (await ins(A, {}, ver)).rows[0].id as string;
    await admin.query('DELETE FROM week_versions WHERE id = $1', [ver]);
    expect((await admin.query('SELECT 1 FROM pdf_artifacts WHERE id = $1', [art])).rowCount).toBe(0);
  });
});

describe('RLS', () => {
  const asTenant = async <T>(tenant: string | null, fn: () => Promise<T>): Promise<T> => {
    await app.query('BEGIN');
    try {
      if (tenant) await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
      return await fn();
    } finally {
      await app.query('ROLLBACK');
    }
  };
  it('a tabela tem RLS ligada, forçada e política', async () => {
    const r = await admin.query("SELECT relrowsecurity, relforcerowsecurity, (SELECT count(*) FROM pg_policies WHERE tablename = 'pdf_artifacts')::int AS pol FROM pg_class WHERE relname = 'pdf_artifacts'");
    expect(r.rows[0]).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    expect(r.rows[0].pol).toBeGreaterThanOrEqual(1);
  });
  it('cada equipe vê só os seus; sem equipe no contexto não vê nada; equipe outra não altera nem apaga', async () => {
    const mine = await asTenant(A.tenantId, async () => (await app.query('SELECT tenant_id FROM pdf_artifacts')).rows.map((r) => r.tenant_id as string));
    expect(mine.length).toBeGreaterThan(0);
    expect(new Set(mine)).toEqual(new Set([A.tenantId]));
    expect(await asTenant(null, async () => (await app.query('SELECT 1 FROM pdf_artifacts')).rowCount)).toBe(0);
    const other = await asTenant(randomUUID(), async () => ({
      sel: (await app.query('SELECT 1 FROM pdf_artifacts')).rowCount,
      upd: (await app.query("UPDATE pdf_artifacts SET status = 'failed'")).rowCount,
      del: (await app.query('DELETE FROM pdf_artifacts')).rowCount,
    }));
    expect(other).toEqual({ sel: 0, upd: 0, del: 0 });
  });
  it('a equipe A não grava linha em nome da B', async () => {
    await app.query('BEGIN');
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]);
    await expect(app.query("INSERT INTO pdf_artifacts (tenant_id, kind, week_version_id, status) VALUES ($1, 'week', $2, 'pending')", [B.tenantId, B.ids.weekVersionId])).rejects.toMatchObject({ code: '42501' });
    await app.query('ROLLBACK');
  });
});
