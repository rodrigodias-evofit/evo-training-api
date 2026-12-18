/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 4b: um id de OUTRA equipe no meio de 100 operações não derruba o lote. Também prova `tryWrite` no PostgreSQL real (L-109).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db } from '../../src/platform/db/index.js';
import { tryWrite } from '../../src/platform/sync/index.js';
import { openHealth } from '../support/health-text.js';
import { buildTrainingWorld, count, freeLimiter, op, sessionData, setData, sync, type Op, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('syncmid'); });
afterAll(async () => { await w?.close(); });

const rowOf = async (table: string, id: string) => (await w.admin.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0];

describe('100 operações com o id de outra equipe no meio', () => {
  it('série: 200, a do meio volta ID_CONFLICT, as outras 99 voltam applied e estão no banco; a linha da outra equipe não muda', async () => {
    const sessionId = randomUUID();
    const ops: Op[] = [op('session', sessionData(w.A), { id: sessionId })];
    for (let i = 1; i <= 99; i++) ops.push(op('set', setData(w.A, sessionId, { setNo: i }), i === 50 ? { id: w.B.ids.workoutSetId! } : {}));
    const before = await rowOf('workout_sets', w.B.ids.workoutSetId!);
    freeLimiter(w);
    const r = await sync(w, ops);
    expect(r.status).toBe(200);
    const res = r.body.results as any[];
    expect(res).toHaveLength(100);
    expect(res[50]).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT', action: 'retry_with_new_id', id: w.B.ids.workoutSetId });
    expect(res.filter((x, i) => i !== 50).every((x) => x.result === 'applied')).toBe(true);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE session_id = $1', [sessionId])).toBe(98);
    expect(await rowOf('workout_sets', w.B.ids.workoutSetId!)).toEqual(before);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE id = $1 AND tenant_id = $2', [w.B.ids.workoutSetId, w.A.tenantId])).toBe(0);
  });

  it('sessão e alerta de dor (com a autorização): a mesma coisa', async () => {
    const ops: Op[] = [];
    for (let i = 0; i < 100; i++) ops.push(op('session', sessionData(w.A), i === 40 ? { id: w.B.ids.workoutSessionId! } : {}));
    const before = await rowOf('workout_sessions', w.B.ids.workoutSessionId!);
    freeLimiter(w);
    const r = await sync(w, ops);
    expect(r.status).toBe(200);
    expect(r.body.results[40]).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT' });
    expect(r.body.results.filter((x: any) => x.result === 'applied')).toHaveLength(99);
    expect(await rowOf('workout_sessions', w.B.ids.workoutSessionId!)).toEqual(before);

    await w.admin.query(`INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision) VALUES ($1, $2, 'health', 2, 'granted')`, [w.A.tenantId, w.A.athleteId]);
    const s = r.body.results[0].id as string;
    const pain = [op('pain_alert', { sessionId: s, exerciseId: w.A.ids.exerciseId, note: 'x' }, { id: w.B.ids.painAlertId! }), op('pain_alert', { sessionId: s, exerciseId: w.A.ids.exerciseId, note: null })];
    freeLimiter(w);
    const p = await sync(w, pain);
    expect(p.body.results.map((x: any) => x.code ?? x.result)).toEqual(['ID_CONFLICT', 'applied']);
    const stored = await rowOf('pain_alerts', w.B.ids.painAlertId!);
    expect(openHealth('pain_alerts', w.B.tenantId, stored.id, stored.note_enc)).toBe('Dor ao descer');
  });
});

describe('tryWrite no PostgreSQL real', () => {
  const app = () => w.app.get(Db);
  const inA = <T>(fn: (db: Db) => Promise<T>) => app().asTenant(w.A.tenantId, () => app().transaction(() => fn(app())));

  it('23505 (id repetido) e 42501 da RLS (linha de outra equipe) viram ok:false e a transação continua usável', async () => {
    const dup = await inA(async (db) => {
      const r = await tryWrite(db.client(), () => db.client().$executeRaw`INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at)
        VALUES (${w.A.ids.workoutSessionId}::uuid, app_tenant_id(), ${w.A.athleteId}::uuid, ${w.A.ids.weekVersionId}::uuid, 1, ${randomUUID()}::uuid, now())`);
      return { r, still: (await db.client().$queryRaw<{ one: number }[]>`SELECT 1 AS one`)[0]!.one };
    });
    expect(dup).toEqual({ r: { ok: false, pgCode: '23505' }, still: 1 });

    const rls = await inA(async (db) => {
      const r = await tryWrite(db.client(), () => db.client().$executeRaw`INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at)
        VALUES (${randomUUID()}::uuid, ${w.B.tenantId}::uuid, ${w.B.athleteId}::uuid, ${w.B.ids.weekVersionId}::uuid, 1, ${randomUUID()}::uuid, now())`);
      return { r, still: (await db.client().$queryRaw<{ one: number }[]>`SELECT 1 AS one`)[0]!.one };
    });
    expect(rls).toEqual({ r: { ok: false, pgCode: '42501' }, still: 1 });

    const hidden = await inA(async (db) => {
      const r = await tryWrite(db.client(), () => db.client().$executeRaw`INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at)
        VALUES (${w.B.ids.workoutSessionId}::uuid, app_tenant_id(), ${w.A.athleteId}::uuid, ${w.A.ids.weekVersionId}::uuid, 1, ${randomUUID()}::uuid, now())
        ON CONFLICT (id) DO UPDATE SET effort_rpe = 5 WHERE workout_sessions.client_rev < 2`);
      return r;
    });
    expect(hidden).toEqual({ ok: false, pgCode: '42501' });
  });

  it('42501 por falta de GRANT NÃO vira conflito: o erro sobe (500 no lote)', async () => {
    await w.admin.query('CREATE TABLE evo_sem_grant (id int)');
    await expect(inA((db) => tryWrite(db.client(), () => db.client().$executeRaw`INSERT INTO evo_sem_grant VALUES (1)`))).rejects.toThrow();
    // o erro volta ao ponto de salvamento antes de subir: sem isso a transação ficaria quebrada para quem a reaproveitasse
  });

  it('sucesso devolve o valor e libera o ponto de salvamento', async () => {
    const r = await inA((db) => tryWrite(db.client(), async () => (await db.client().$queryRaw<{ n: number }[]>`SELECT 7 AS n`)[0]!.n));
    expect(r).toEqual({ ok: true, value: 7 });
    expect(pg).toBeDefined();
  });
});
