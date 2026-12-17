/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 2: lote de 100 operações (1 sessão e 99 séries) enviado duas vezes não duplica nada, nem em lotes paralelos.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTrainingWorld, count, freeLimiter, op, setData, sessionData, sync, type Op, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('syncoff', 16); });
afterAll(async () => { await w?.close(); });

/** Uma sessão e `n` séries, todas com id fixo (o mesmo lote pode ser reenviado). */
function batch(n: number): { ops: Op[]; sessionId: string } {
  const sessionId = randomUUID();
  const ops: Op[] = [op('session', sessionData(w.A), { id: sessionId })];
  for (let i = 1; i <= n; i++) ops.push(op('set', setData(w.A, sessionId, { setNo: i }), { id: randomUUID() }));
  return { ops, sessionId };
}

describe('lote de 100 operações enviado duas vezes', () => {
  it('primeira vez 100 applied; segunda 100 duplicate; o banco tem 100 linhas; tempo somado abaixo de 60 s', async () => {
    const { ops, sessionId } = batch(99);
    const t0 = Date.now();
    const first = await sync(w, ops);
    const t1 = Date.now();
    const second = await sync(w, ops);
    const t2 = Date.now();
    expect(first.status).toBe(200);
    expect(first.body.results).toHaveLength(100);
    expect(first.body.results.every((r: any) => r.result === 'applied' && r.action === 'remove' && r.serverRev === 1)).toBe(true);
    expect(second.body.results.every((r: any) => r.result === 'duplicate' && r.action === 'remove' && r.serverRev === 1)).toBe(true);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = $1', [sessionId])).toBe(1);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE session_id = $1', [sessionId])).toBe(99);
    expect(t2 - t0).toBeLessThan(60_000);
    console.log(`sync-offline: primeiro ${t1 - t0} ms, segundo ${t2 - t1} ms`);
  });

  it('a resposta traz um item por operação, na ordem de seq, com seq, entity e id', async () => {
    const { ops } = batch(5);
    const r = await sync(w, ops);
    expect(r.body.results.map((x: any) => [x.seq, x.entity, x.id])).toEqual(ops.map((o) => [o.seq, o.entity, o.id]));
  });
});

describe('a mesma operação em lotes paralelos nunca duplica', () => {
  it('8 lotes iguais ao mesmo tempo: cada operação é applied exatamente uma vez e as linhas existem uma vez só', async () => {
    const { ops, sessionId } = batch(29);
    freeLimiter(w);
    const rs = await Promise.all(Array.from({ length: 8 }, () => sync(w, ops)));
    for (const r of rs) expect(r.status).toBe(200);
    const all = rs.flatMap((r) => r.body.results as any[]);
    for (const o of ops) {
      const mine = all.filter((x) => x.id === o.id);
      expect(mine).toHaveLength(8);
      expect(mine.filter((x) => x.result === 'applied'), `operação ${o.entity} ${o.seq}`).toHaveLength(1);
      expect(mine.filter((x) => x.result === 'duplicate')).toHaveLength(7);
    }
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = $1', [sessionId])).toBe(1);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE session_id = $1', [sessionId])).toBe(29);
  });

  it('lotes paralelos com revisões diferentes da mesma sessão: vale a maior e nenhuma linha dobra', async () => {
    const id = randomUUID();
    const mk = (rev: number) => op('session', sessionData(w.A, { effortRpe: 5 + rev / 2 }), { id, rev });
    freeLimiter(w);
    const rs = await Promise.all([1, 2, 3, 4, 5].map((rev) => sync(w, [mk(rev)])));
    for (const r of rs) expect(r.status).toBe(200);
    const row = (await w.admin.query('SELECT client_rev, effort_rpe FROM workout_sessions WHERE id = $1', [id])).rows;
    expect(row).toHaveLength(1);
    expect(row[0].client_rev).toBe(5);
    expect(Number(row[0].effort_rpe)).toBe(7.5);
  });
});
