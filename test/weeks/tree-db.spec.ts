// HIST-ET-013: a árvore no banco. Isolamento por equipe, vocabulário e regras de unicidade valem mesmo para quem escreve direto.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let B: TeamSeed;
beforeAll(async () => {
  td = await createTestDatabase('weekstree');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
});
afterAll(async () => {
  await admin?.end();
  await td?.drop();
});

const code = async (p: Promise<unknown>): Promise<string> => p.then(() => 'ok', (e: { code?: string }) => e.code ?? 'sem-codigo');
const newWeek = async (t: TeamSeed, start: string) => (await admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [t.tenantId, t.athleteId, t.coachId, start])).rows[0].id as string;
const newVersion = (t: TeamSeed, weekId: string, no: number, state: string, over: Record<string, unknown> = {}) =>
  admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, revision)
     VALUES ($1, $2, $3, $4, $5, $6, 'manual', 'empty', 'method-v1', $7, $8, $9) RETURNING id`,
    [t.tenantId, weekId, no, state, over.intent ?? 'progredir', over.phase ?? 'base', t.coachId, over.approvedBy ?? (['published', 'archived'].includes(state) ? t.adminId : null), over.revision ?? 1],
  );

describe('RLS e papel app', () => {
  it('as cinco tabelas têm RLS ligada e forçada', async () => {
    const r = await admin.query("SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('weeks','week_versions','week_days','week_blocks','week_items') ORDER BY 1");
    expect(r.rows).toHaveLength(5);
    expect(r.rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true);
  });
  it('com a equipe B no contexto, o papel app não vê nem escreve nada da equipe A', async () => {
    const c = new pg.Client({ connectionString: td.appUrl });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [B.tenantId]);
      for (const t of ['weeks', 'week_versions', 'week_days', 'week_blocks', 'week_items']) {
        const seen = await c.query(`SELECT DISTINCT tenant_id FROM ${t}`);
        expect(seen.rows.map((x) => x.tenant_id), t).toEqual([B.tenantId]);
      }
      await c.query('SAVEPOINT s');
      expect(await code(c.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4)', [A.tenantId, A.athleteId, A.coachId, '2070-01-05']))).toBe('42501');
    } finally {
      await c.query('ROLLBACK');
      await c.end();
    }
  });
  it('sem equipe no contexto o papel app não vê linha', async () => {
    const c = new pg.Client({ connectionString: td.appUrl });
    await c.connect();
    try {
      expect(Number((await c.query('SELECT count(*) AS n FROM week_items')).rows[0].n)).toBe(0);
    } finally {
      await c.end();
    }
  });
});

describe('referências entre equipes', () => {
  it('item com exercício particular de outra equipe: recusado (23503), mesmo escrevendo como dono do banco', async () => {
    const week = await newWeek(A, '2070-02-02');
    const ver = (await newVersion(A, week, 1, 'draft')).rows[0].id;
    const day = (await admin.query('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 1) RETURNING id', [A.tenantId, ver])).rows[0].id;
    const blk = (await admin.query("INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id", [A.tenantId, day])).rows[0].id;
    const ins = (ex: string) => admin.query("INSERT INTO week_items (tenant_id, block_id, position, exercise_id, load_kind, origin) VALUES ($1, $2, 0, $3, 'none', 'coach')", [A.tenantId, blk, ex]);
    expect(await code(ins(B.ids.exerciseId!))).toBe('23503');
    expect(await code(ins(A.ids.exerciseId!))).toBe('ok');
  });
  it('dia ligado a versão de outra equipe: chave composta recusa (23503)', async () => {
    const ver = (await newVersion(B, await newWeek(B, '2070-02-09'), 1, 'draft')).rows[0].id; // rascunho: o gatilho da versão publicada (HIST-ET-015) dispara antes da chave
    expect(await code(admin.query('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 5)', [A.tenantId, ver]))).toBe('23503');
  });
  it('semana com aluno de outra equipe: recusada (23503)', async () => {
    expect(await code(admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4)', [A.tenantId, B.athleteId, A.coachId, '2070-03-02']))).toBe('23503');
  });
});

describe('regras de unicidade e vocabulário', () => {
  it('uma versão aberta e uma publicada por semana', async () => {
    const week = await newWeek(A, '2070-04-06');
    await newVersion(A, week, 1, 'draft');
    expect(await code(newVersion(A, week, 2, 'in_review'))).toBe('23505');
    await newVersion(A, week, 3, 'published');
    expect(await code(newVersion(A, week, 4, 'published'))).toBe('23505');
    await newVersion(A, week, 5, 'archived'); // arquivadas podem ser várias
    await newVersion(A, week, 6, 'archived');
  });
  it('publicada ou arquivada sem aprovador é recusada (23514)', async () => {
    const week = await newWeek(A, '2070-05-04');
    expect(await code(admin.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by) VALUES ($1, $2, 1, 'published', 'progredir', 'base', 'manual', 'empty', 'm', $3)`, [A.tenantId, week, A.coachId]))).toBe('23514');
  });
  it('valores fora do vocabulário do motor são recusados', async () => {
    const week = await newWeek(A, '2070-06-01');
    expect(await code(newVersion(A, week, 1, 'draft', { intent: 'consolidar' }))).toBe('23514');
    expect(await code(newVersion(A, week, 1, 'draft', { phase: 'inventada' }))).toBe('23514');
    expect(await code(newVersion(A, week, 1, 'draft', { revision: 0 }))).toBe('23514');
    const ver = (await newVersion(A, week, 1, 'draft')).rows[0].id;
    expect(await code(admin.query('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 8)', [A.tenantId, ver]))).toBe('23514');
    expect(await code(admin.query('INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, 1, 3)', [A.tenantId, ver]))).toBe('23514');
    const day = (await admin.query('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 1) RETURNING id', [A.tenantId, ver])).rows[0].id;
    expect(await code(admin.query("INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'musculacao')", [A.tenantId, day]))).toBe('23514');
    const blk = (await admin.query("INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id", [A.tenantId, day])).rows[0].id;
    const item = (cols: string, vals: string) => admin.query(`INSERT INTO week_items (tenant_id, block_id, position, exercise_id, ${cols}) VALUES ($1, $2, 0, $3, ${vals})`, [A.tenantId, blk, A.ids.exerciseId]);
    expect(await code(item('load_kind, load_value, origin', "'pct_1rm', 131, 'ai'"))).toBe('23514');
    expect(await code(item('load_kind, load_value, origin', "'rpe', 11, 'coach'"))).toBe('23514');
    expect(await code(item('load_kind, origin', "'none', 'robo'"))).toBe('23514');
  });
  it('apagar a versão leva a árvore junto; apagar o pedido de IA só solta o vínculo', async () => {
    const week = await newWeek(A, '2070-07-06');
    const req = (await admin.query("INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, period) VALUES ($1, 'week', $2, $3, 'failed', 0, '2000-01') RETURNING id", [A.tenantId, A.coachId, A.athleteId])).rows[0].id;
    const ver = (await admin.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, ai_request_id) VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'ai', 'ai', 'm', $3, $4) RETURNING id`, [A.tenantId, week, A.coachId, req])).rows[0].id;
    expect(await code(admin.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, ai_request_id, approved_by) VALUES ($1, $2, 2, 'archived', 'progredir', 'base', 'ai', 'ai', 'm', $3, $4, $5)`, [A.tenantId, week, A.coachId, req, A.adminId]))).toBe('23505'); // um pedido gera no máximo uma versão
    await admin.query('DELETE FROM ai_requests WHERE id = $1', [req]);
    expect((await admin.query('SELECT ai_request_id FROM week_versions WHERE id = $1', [ver])).rows[0].ai_request_id).toBeNull();
    const day = (await admin.query('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 1) RETURNING id', [A.tenantId, ver])).rows[0].id;
    await admin.query('DELETE FROM week_versions WHERE id = $1', [ver]);
    expect(Number((await admin.query('SELECT count(*) AS n FROM week_days WHERE id = $1', [day])).rows[0].n)).toBe(0);
  });
});
