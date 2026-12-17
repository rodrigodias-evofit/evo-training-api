/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 10: uma equipe nunca lê nem altera dado de outra (as 12 rotas e as 6 tabelas).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { connect } from '../support/db.js';
import { asApp, attempt, movement, setup, wodBody, type Env } from './support.js';

let env: Env;
const TABLES = ['cohorts', 'cohort_members', 'wods', 'wod_blocks', 'wod_movements', 'wod_results'] as const;
const strip = (b: any) => JSON.stringify({ ...b, error: { ...b.error, requestId: '-' } });

beforeAll(async () => { env = await setup('wodsrls'); });
afterAll(async () => { await env?.close(); });

describe('as 12 rotas, com ids da equipe A, chamadas pela equipe B', () => {
  it('rotas com id respondem 404 NOT_FOUND com o mesmo corpo de um id inexistente (e nada muda na A)', async () => {
    const { cohortId, wodId, draftWodId } = env.A.ids as Record<string, string>;
    const key = () => ({ 'idempotency-key': randomUUID() });
    const body = wodBody([movement(env.B.ids.exerciseFreeId!)]);
    const calls: Array<[number, string, string, unknown, boolean]> = [
      [71, 'PATCH', `/v1/cohorts/${cohortId}`, { name: 'Invasão' }, true],
      [72, 'PUT', `/v1/cohorts/${cohortId}/members`, { athleteIds: [] }, true],
      [73, 'DELETE', `/v1/cohorts/${cohortId}`, undefined, true],
      [76, 'GET', `/v1/wods/${wodId}`, undefined, true],
      [77, 'PUT', `/v1/wods/${draftWodId}`, body, true],
      [78, 'POST', `/v1/wods/${draftWodId}/publish`, {}, true],
      [79, 'POST', `/v1/wods/${wodId}/duplicate`, undefined, true],
      [80, 'GET', `/v1/wods/${wodId}/board`, undefined, true],
    ];
    for (const [n, method, path, b] of calls) {
      const real = await api<any>(env.app, method, path, { token: env.B.tokens.coach, body: b, headers: key() });
      const ghost = await api<any>(env.app, method, path.replace(/[0-9a-f-]{36}/, randomUUID()), { token: env.B.tokens.coach, body: b, headers: key() });
      expect([n, real.status, real.body.error.code]).toEqual([n, 404, 'NOT_FOUND']);
      expect(strip(real.body)).toBe(strip(ghost.body));
    }
    // o aluno da equipe B também não lê o quadro da A
    expect((await env.get(`/v1/wods/${wodId}/board`, env.B.tokens.athlete)).status).toBe(404);
    // nada mudou na equipe A
    expect((await env.admin.query('SELECT name, archived_at FROM cohorts WHERE id = $1', [cohortId])).rows[0]).toMatchObject({ archived_at: null });
    expect((await env.admin.query('SELECT state FROM wods WHERE id = $1', [draftWodId])).rows[0].state).toBe('draft');
    expect((await env.admin.query('SELECT count(*)::int AS n FROM cohort_members WHERE cohort_id = $1', [cohortId])).rows[0].n).toBe(1);
  });
  it('as rotas que criam, com id da equipe A no corpo, também respondem 404 e não gravam', async () => {
    const before = await env.admin.query('SELECT (SELECT count(*) FROM cohorts) AS c, (SELECT count(*) FROM wods) AS w');
    const a = await env.send('POST', '/v1/cohorts', env.B.tokens.coach, { name: 'Com aluno da A', athleteIds: [env.A.athleteId] });
    expect([a.status, a.body.error.code]).toEqual([404, 'NOT_FOUND']);
    const w = await env.send('POST', '/v1/wods', env.B.tokens.coach, wodBody([movement(env.B.ids.exerciseFreeId!)], { cohortId: env.A.ids.cohortId }));
    expect([w.status, w.body.error.code]).toEqual([404, 'NOT_FOUND']);
    const p = await env.send('POST', `/v1/wods/${env.B.ids.draftWodId}/publish`, env.B.tokens.coach, { cohortId: env.A.ids.cohortId }, { 'idempotency-key': randomUUID() });
    expect([p.status, p.body.error.code]).toEqual([404, 'NOT_FOUND']);
    expect((await env.admin.query('SELECT state FROM wods WHERE id = $1', [env.B.ids.draftWodId])).rows[0].state).toBe('draft');
    expect((await env.admin.query('SELECT (SELECT count(*) FROM cohorts) AS c, (SELECT count(*) FROM wods) AS w')).rows[0]).toEqual(before.rows[0]);
  });
  it('as listas 69 e 74 devolvem só objetos da equipe do token', async () => {
    const cohorts = await env.get('/v1/cohorts?limit=100', env.B.tokens.coach);
    expect(cohorts.body.items.map((i: any) => i.id)).toEqual([env.B.ids.cohortId]);
    const wods = await env.get('/v1/wods?limit=100', env.B.tokens.coach);
    expect(wods.body.items.map((i: any) => i.id).sort()).toEqual([env.B.ids.wodId, env.B.ids.draftWodId].sort());
    expect(cohorts.text + wods.text).not.toContain(env.A.ids.cohortId!);
  });
  it('um exercício da equipe A num WOD da B é violação R10, e o WOD da A não vaza pelo catálogo', async () => {
    const r = await env.send('POST', '/v1/wods', env.B.tokens.coach, wodBody([movement(env.A.ids.exerciseFreeId!)]));
    expect([r.status, r.body.error.details]).toEqual([422, [{ rule: 'R10', path: 'blocks.0.movements.0.exerciseId' }]]);
  });
});

describe('as 6 tabelas, no papel app', () => {
  it.each(TABLES)('%s: a equipe B não lê nenhuma linha da A e a A lê as suas', async (t) => {
    const asB = await asApp(env.td.appUrl, env.B.tenantId, async (c) => (await c.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = $1`, [env.A.tenantId])).rows[0].n as number);
    expect(asB).toBe(0);
    const total = await asApp(env.td.appUrl, env.B.tenantId, async (c) => (await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number);
    const own = (await env.admin.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant_id = $1`, [env.B.tenantId])).rows[0].n as number;
    expect(total).toBe(own);
    expect(own).toBeGreaterThan(0);
  });
  it('sem contexto de equipe, nenhuma linha', async () => {
    const c = await connect(env.td.appUrl);
    try {
      for (const t of TABLES) expect((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
    } finally {
      await c.end();
    }
  });

  /** Tudo que a equipe B tenta fazer com linhas e com o tenant_id da A. Devolve o resultado de cada tentativa. */
  async function attacks(): Promise<Record<string, string>> {
    const { cohortId, wodId } = env.A.ids as Record<string, string>;
    const bk = (await env.admin.query('SELECT id FROM wod_blocks WHERE wod_id = $1', [env.A.ids.draftWodId])).rows[0].id as string;
    return asApp(env.td.appUrl, env.B.tenantId, async (c) => {
      const out: Record<string, string> = {};
      const rows = async (sql: string, p: unknown[]): Promise<string> => {
        await c.query('SAVEPOINT r');
        try {
          return String((await c.query(sql, p)).rowCount ?? 0);
        } catch (e) {
          return (e as { code?: string }).code ?? 'erro'; // por exemplo 23503, quando a linha apagada ainda é referenciada
        } finally {
          await c.query('ROLLBACK TO r');
        }
      };
      out['UPDATE cohorts da A'] = (await rows(`UPDATE cohorts SET name = 'x' WHERE id = $1`, [cohortId]));
      out['DELETE cohorts da A'] = (await rows('DELETE FROM cohorts WHERE id = $1', [cohortId]));
      out['UPDATE wod_blocks da A (rascunho)'] = (await rows(`UPDATE wod_blocks SET title = 'x' WHERE id = $1`, [bk]));
      out['DELETE wod_results da A'] = (await rows('DELETE FROM wod_results WHERE wod_id = $1', [wodId]));
      const t = env.A.tenantId;
      const ins: Array<[string, string, unknown[]]> = [
        ['INSERT cohorts', `INSERT INTO cohorts (tenant_id, name, name_key, created_by) VALUES ($1, 'x', 'x', $2)`, [t, env.A.coachId]],
        ['INSERT cohort_members', 'INSERT INTO cohort_members (tenant_id, cohort_id, athlete_id) VALUES ($1, $2, $3)', [t, cohortId, env.A.athleteId]],
        ['INSERT wods', `INSERT INTO wods (tenant_id, author_id, title, format, modality) VALUES ($1, $2, 'x', 'for_time', 'solo')`, [t, env.A.coachId]],
        ['INSERT wod_blocks', 'INSERT INTO wod_blocks (tenant_id, wod_id, position) VALUES ($1, $2, 9)', [t, env.A.ids.draftWodId]],
        ['INSERT wod_movements', 'INSERT INTO wod_movements (tenant_id, block_id, position, exercise_id, reps) VALUES ($1, $2, 9, $3, 1)', [t, bk, env.A.ids.exerciseFreeId]],
        ['INSERT wod_results', `INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, performed_at) VALUES ($1, $2, $3, 'rx', 'time', 1, now())`, [t, wodId, env.A.athleteId]],
      ];
      for (const [label, sql, p] of ins) out[label] = await attempt(c, sql, p);
      return out;
    });
  }
  it('UPDATE e DELETE de linhas da A afetam 0 linhas e INSERT com o tenant_id da A falha com 42501, nas 6 tabelas', async () => {
    const r = await attacks();
    expect(r).toEqual({
      'UPDATE cohorts da A': '0', 'DELETE cohorts da A': '0', 'UPDATE wod_blocks da A (rascunho)': '0', 'DELETE wod_results da A': '0',
      'INSERT cohorts': '42501', 'INSERT cohort_members': '42501', 'INSERT wods': '42501', 'INSERT wod_blocks': '42501',
      'INSERT wod_movements': '42501', 'INSERT wod_results': '42501',
    });
  });
  it('o teste enxerga a falta de proteção: com a política desligada, a equipe B passa a ler e a alterar a A', async () => {
    for (const t of TABLES) await env.admin.query(`ALTER TABLE ${t} DISABLE ROW LEVEL SECURITY`);
    try {
      const r = await attacks();
      expect(r['UPDATE cohorts da A']).toBe('1');
      expect(r['INSERT cohorts']).toBe('ok');
      const leak = await asApp(env.td.appUrl, env.B.tenantId, async (c) => (await c.query('SELECT count(*)::int AS n FROM wods WHERE tenant_id = $1', [env.A.tenantId])).rows[0].n as number);
      expect(leak).toBeGreaterThan(0);
    } finally {
      for (const t of TABLES) await env.admin.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
    }
    expect((await attacks())['INSERT cohorts']).toBe('42501');
  });
});
