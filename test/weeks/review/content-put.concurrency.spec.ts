// HIST-ET-014, critério 2: gravações simultâneas com a mesma revisão. Uma passa, as outras recebem REVISION_CONFLICT.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addExercise, bodyBlock, bodyDay, bodyItem, buildWeeksWorld, decide, itemRows, newCase, put, seedTree, versionRow, type WeeksWorld } from './world.js';

let w: WeeksWorld;
let ex: string;
beforeAll(async () => { w = await buildWeeksWorld('rvconc'); ex = await addExercise(w); });
afterAll(async () => { await w?.close(); });

const body = (n: number) => ({ days: [bodyDay(1, [bodyBlock('strength', Array.from({ length: n }, () => bodyItem(ex)))])] });

describe('rota 51 com a mesma revisão ao mesmo tempo', () => {
  it('duas gravações: uma 200, a outra 409 REVISION_CONFLICT; a revisão sobe só 1 e a árvore é a de quem passou', async () => {
    const c = await newCase(w);
    const rs = await Promise.all([put(w, c.versionId, 1, body(2)), put(w, c.versionId, 1, body(3))]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 409)!.body.error.code).toBe('REVISION_CONFLICT');
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
    const winner = rs.find((r) => r.status === 200)!;
    expect((await itemRows(w, c.versionId)).length).toBe(winner.body.version.days[0].blocks[0].items.length);
  });
  it('dez gravações: exatamente uma passa', async () => {
    const c = await newCase(w);
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => put(w, c.versionId, 1, body(1 + (i % 3)))));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(9);
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
  });
});

describe('rota 54 ao mesmo tempo', () => {
  it('a mesma decisão duas vezes: uma 200 e a outra 409 CHANGE_NOT_PENDING; a revisão sobe só 1', async () => {
    const c = await newCase(w);
    const [a] = await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex, loadKind: 'pct_1rm', loadValue: 80, origin: 'ai', change: { field: 'pct_1rm', from: 78, to: 80, state: 'pending' } }] }] }]);
    const rs = await Promise.all([decide(w, c.versionId, [{ itemId: a, decision: 'revert' }]), decide(w, c.versionId, [{ itemId: a, decision: 'revert' }])]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 409)!.body.error.code).toBe('CHANGE_NOT_PENDING');
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
    expect((await itemRows(w, c.versionId))[0]).toMatchObject({ load_value: 78, change_state: 'reverted' });
  });
});
