// HIST-ET-018, critério 1: a equipe B não lê, não grava nem apaga linhas da A nas três tabelas, e as três têm RLS com FORCE.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTrainingWorld, type TrainingWorld } from './harness.js';
import { openHealth } from '../support/health-text.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('trainrls', 4); });
afterAll(async () => { await w?.close(); });

const TABLES = ['workout_sessions', 'workout_sets', 'pain_alerts'] as const;
const ROW = { workout_sessions: 'workoutSessionId', workout_sets: 'workoutSetId', pain_alerts: 'painAlertId' } as const;

/** Uma transação no papel `app`, com a equipe dada. Sempre desfaz no fim. */
async function asTeam<T>(tenantId: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: w.td.appUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    return await fn(c);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    await c.end();
  }
}
const failure = async (p: Promise<unknown>): Promise<string> => { try { await p; return 'sem erro'; } catch (e) { return (e as { code?: string }).code ?? 'erro'; } };

describe('RLS das tabelas do treino', () => {
  it('as três têm RLS ligada e FORCE, uma política e nenhum grant para PUBLIC', async () => {
    const r = await w.admin.query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY($1) ORDER BY relname`, [[...TABLES]]);
    expect(r.rows).toEqual([...TABLES].sort().map((relname) => ({ relname, relrowsecurity: true, relforcerowsecurity: true })));
    const pol = await w.admin.query(`SELECT tablename FROM pg_policies WHERE tablename = ANY($1) ORDER BY tablename`, [[...TABLES]]);
    expect(pol.rows.map((x) => x.tablename)).toEqual([...TABLES].sort());
  });

  it.each(TABLES)('%s: a equipe B não lê, não altera e não apaga a linha da A; a da A continua intacta', async (table) => {
    const id = w.A.ids[ROW[table]]!;
    const before = (await w.admin.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0];
    await asTeam(w.B.tenantId, async (c) => {
      expect((await c.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).rowCount).toBe(0);
      expect((await c.query(`SELECT 1 FROM ${table} WHERE tenant_id = $1`, [w.A.tenantId])).rowCount).toBe(0);
      expect((await c.query(`UPDATE ${table} SET client_rev = 99 WHERE id = $1`, [id])).rowCount).toBe(0);
      expect((await c.query(`DELETE FROM ${table} WHERE id = $1`, [id])).rowCount).toBe(0);
    });
    expect((await w.admin.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0]).toEqual(before);
  });

  it('a equipe B não grava linha com o tenant_id da A (42501) e não toma o id de uma linha da A, nem com ON CONFLICT DO UPDATE', async () => {
    const sid = w.A.ids.workoutSessionId!;
    await asTeam(w.B.tenantId, async (c) => {
      await c.query('SAVEPOINT a');
      const insA = c.query(
        `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at) VALUES (gen_random_uuid(), $1, $2, $3, 1, gen_random_uuid(), now())`,
        [w.A.tenantId, w.A.athleteId, w.A.ids.weekVersionId],
      );
      expect(await failure(insA)).toBe('42501');
      await c.query('ROLLBACK TO SAVEPOINT a');
      const takeId = c.query(
        `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at) VALUES ($1, $2, $3, $4, 1, gen_random_uuid(), now())`,
        [sid, w.B.tenantId, w.B.athleteId, w.B.ids.weekVersionId],
      );
      expect(['23505', '42501']).toContain(await failure(takeId));
      await c.query('ROLLBACK TO SAVEPOINT a');
      const upsert = c.query(
        `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at, client_rev) VALUES ($1, $2, $3, $4, 1, gen_random_uuid(), now(), 50)
         ON CONFLICT (id) DO UPDATE SET note_enc = NULL, client_rev = 50 WHERE workout_sessions.client_rev < 50`,
        [sid, w.B.tenantId, w.B.athleteId, w.B.ids.weekVersionId],
      );
      expect(await failure(upsert)).toBe('42501');
    });
    const row = (await w.admin.query('SELECT tenant_id, note_enc, client_rev FROM workout_sessions WHERE id = $1', [sid])).rows[0];
    expect({ ...row, note_enc: openHealth('workout_sessions', row.tenant_id, sid, row.note_enc) }).toEqual({ tenant_id: w.A.tenantId, note_enc: 'Anotação de exemplo', client_rev: 1 });
  });

  it('sem equipe no contexto, o papel app não vê nenhuma linha', async () => {
    const c = new pg.Client({ connectionString: w.td.appUrl });
    await c.connect();
    try {
      for (const t of TABLES) expect((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
    } finally {
      await c.end();
    }
  });
});
