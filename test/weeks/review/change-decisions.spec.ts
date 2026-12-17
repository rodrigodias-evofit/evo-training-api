/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-014, rota 54 (critério 9) e a confirmação por edição (critério 10).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeDecisionsResponseSchema } from '../../../src/modules/weeks/api/content.dto.js';
import { count } from '../harness.js';
import { addExercise, auditRows, bodyBlock, bodyDay, bodyItem, buildWeeksWorld, decide, itemRows, newCase, put, seedTree, versionRow, type WeeksWorld } from './world.js';

let w: WeeksWorld;
let ex: string;
beforeAll(async () => { w = await buildWeeksWorld('rvdecide'); ex = await addExercise(w); });
afterAll(async () => { await w?.close(); });

const pending = (field: 'pct_1rm' | 'rpe', from: number, to: number, state = 'pending') => ({ exerciseId: ex, loadKind: field, loadValue: to, origin: 'ai', change: { field, from, to, state } });
/** Três itens pendentes (pct 78→80, rpe 7→8, pct 60→62) e um já decidido. */
async function setup() {
  const c = await newCase(w);
  const ids = await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pending('pct_1rm', 78, 80), pending('rpe', 7, 8), pending('pct_1rm', 60, 62), pending('pct_1rm', 50, 52, 'confirmed')] }] }]);
  return { c, a: ids[0]!, b: ids[1]!, d: ids[2]!, done: ids[3]! };
}

describe('rota 54', () => {
  it('confirm marca confirmed; revert devolve o valor de change_from e marca reverted; a resposta segue o contrato e pending lista só o que falta', async () => {
    const { c, a, b, d } = await setup();
    const r = await decide(w, c.versionId, [{ itemId: a, decision: 'confirm' }, { itemId: b, decision: 'revert' }]);
    expect(r.status).toBe(200);
    expect(() => changeDecisionsResponseSchema.parse(r.body)).not.toThrow();
    const rows = await itemRows(w, c.versionId);
    expect(rows[0]).toMatchObject({ change_state: 'confirmed', load_kind: 'pct_1rm', load_value: 80 });
    expect(rows[1]).toMatchObject({ change_state: 'reverted', load_kind: 'rpe', load_value: 7 }); // voltou ao valor anterior
    expect(rows[2]).toMatchObject({ change_state: 'pending', load_value: 62 });
    expect(r.body.revision).toBe(2);
    expect(r.body.pending.map((p: any) => [p.itemId, p.field, p.from, p.to])).toEqual([[d, 'pct_1rm', 60, 62]]);
    expect(r.body.validation.pendingChangeCount).toBe(1);
    expect(r.body.validation.errors.filter((e: any) => e.rule === 'R12')).toHaveLength(1);
    const reverted = r.body.version.days[0].blocks[0].items.find((i: any) => i.id === b);
    expect(reverted).toMatchObject({ loadValue: 7, change: { state: 'reverted', from: 7, to: 8 } });
  });
  it('grava week.change_decision com { decision, count }: um registro por tipo (no máximo 2 por chamada)', async () => {
    const { c, a, b, d } = await setup();
    await decide(w, c.versionId, [{ itemId: a, decision: 'confirm' }, { itemId: b, decision: 'revert' }, { itemId: d, decision: 'confirm' }]);
    expect(await auditRows(w, 'week.change_decision', c.versionId)).toEqual([{ decision: 'confirmed', count: 2 }, { decision: 'reverted', count: 1 }]);
    const row = (await w.admin.query("SELECT object_type, actor_user_id FROM audit_log WHERE action = 'week.change_decision' AND object_id = $1 LIMIT 1", [c.versionId])).rows[0];
    expect(row).toEqual({ object_type: 'week_version', actor_user_id: w.A.coachId });
  });
  it('tudo ou nada: um item já decidido na lista dá 409 CHANGE_NOT_PENDING e o primeiro NÃO é gravado', async () => {
    const { c, a, done } = await setup();
    const before = await itemRows(w, c.versionId);
    const r = await decide(w, c.versionId, [{ itemId: a, decision: 'revert' }, { itemId: done, decision: 'confirm' }]);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CHANGE_NOT_PENDING');
    expect(await itemRows(w, c.versionId)).toEqual(before);
    expect((await versionRow(w, c.versionId)).revision).toBe(1);
    expect(await auditRows(w, 'week.change_decision', c.versionId)).toEqual([]);
  });
  it('item repetido na lista: 409 CHANGE_NOT_PENDING e nada gravado', async () => {
    const { c, a } = await setup();
    const before = await itemRows(w, c.versionId);
    const r = await decide(w, c.versionId, [{ itemId: a, decision: 'confirm' }, { itemId: a, decision: 'revert' }]);
    expect([r.status, r.body.error.code]).toEqual([409, 'CHANGE_NOT_PENDING']);
    expect(await itemRows(w, c.versionId)).toEqual(before);
  });
  it('decidir de novo o que já foi decidido: 409 CHANGE_NOT_PENDING', async () => {
    const { c, a } = await setup();
    expect((await decide(w, c.versionId, [{ itemId: a, decision: 'revert' }])).status).toBe(200);
    const again = await decide(w, c.versionId, [{ itemId: a, decision: 'revert' }]);
    expect([again.status, again.body.error.code]).toEqual([409, 'CHANGE_NOT_PENDING']);
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
  });
  it('item de outra versão, de outra equipe ou que não existe: 404 e nada gravado (mesmo com item válido na lista)', async () => {
    const { c, a } = await setup();
    const other = await setup();
    const foreignTeam = (await w.admin.query("SELECT i.id FROM week_items i WHERE i.tenant_id = $1 LIMIT 1", [w.B.tenantId])).rows[0]?.id ?? randomUUID();
    for (const itemId of [other.a, foreignTeam, randomUUID()]) {
      const r = await decide(w, c.versionId, [{ itemId: a, decision: 'confirm' }, { itemId, decision: 'confirm' }]);
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe('NOT_FOUND');
    }
    expect((await itemRows(w, c.versionId))[0]!.change_state).toBe('pending');
    expect((await itemRows(w, other.c.versionId))[0]!.change_state).toBe('pending');
  });
  it('versão publicada: 409 WEEK_NOT_EDITABLE; lista vazia, mais de 100, decision fora da lista e campo a mais: 400', async () => {
    const pub = await newCase(w, { state: 'published' });
    const [p] = await seedTree(w, pub.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pending('rpe', 7, 8)] }] }]);
    expect((await decide(w, pub.versionId, [{ itemId: p, decision: 'confirm' }])).body.error.code).toBe('WEEK_NOT_EDITABLE');
    const { c, a } = await setup();
    const bad: unknown[][] = [[], Array.from({ length: 101 }, () => ({ itemId: randomUUID(), decision: 'confirm' })), [{ itemId: a, decision: 'maybe' }], [{ itemId: a, decision: 'confirm', extra: 1 }]];
    for (const decisions of bad) expect((await decide(w, c.versionId, decisions)).status).toBe(400);
    expect((await versionRow(w, c.versionId)).revision).toBe(1);
  });
  it('If-Match é opcional: igual passa, diferente dá REVISION_CONFLICT e nada muda', async () => {
    const { c, a, b } = await setup();
    const stale = await decide(w, c.versionId, [{ itemId: a, decision: 'confirm' }], { headers: { 'if-match': '7' } });
    expect([stale.status, stale.body.error.code, stale.body.error.details]).toEqual([409, 'REVISION_CONFLICT', [{ currentRevision: 1 }]]);
    expect((await itemRows(w, c.versionId))[0]!.change_state).toBe('pending');
    expect((await decide(w, c.versionId, [{ itemId: a, decision: 'confirm' }], { headers: { 'if-match': '1' } })).status).toBe(200);
    expect((await decide(w, c.versionId, [{ itemId: b, decision: 'confirm' }], { headers: { 'if-match': 'x' } })).status).toBe(400);
  });
  it('Idempotency-Key repetida devolve a mesma resposta sem decidir duas vezes', async () => {
    const { c, a } = await setup();
    const key = randomUUID();
    const one = await decide(w, c.versionId, [{ itemId: a, decision: 'revert' }], { headers: { 'idempotency-key': key } });
    const two = await decide(w, c.versionId, [{ itemId: a, decision: 'revert' }], { headers: { 'idempotency-key': key } });
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(two.body).toEqual(one.body);
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
    expect(await count(w, "SELECT count(*) AS n FROM audit_log WHERE action = 'week.change_decision' AND object_id = $1", [c.versionId])).toBe(1);
  });
  it('versão in_review continua in_review depois de decidir', async () => {
    const c = await newCase(w, { state: 'in_review' });
    const [a] = await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pending('rpe', 7, 8)] }] }]);
    expect((await decide(w, c.versionId, [{ itemId: a!, decision: 'confirm' }])).status).toBe(200);
    expect((await versionRow(w, c.versionId)).state).toBe('in_review');
  });
});

describe('editar a carga de um item pendente (critério 10)', () => {
  it('a edição o marca confirmed com change_to igual ao valor novo e grava week.change_decision confirmed; sem editar a carga, continua pending', async () => {
    const { c, a, b } = await setup();
    const keep = (id: string, kind: string, value: number) => bodyItem(ex, { id, loadKind: kind, loadValue: value, changeKeep: true });
    const r = await put(w, c.versionId, 1, { days: [bodyDay(1, [bodyBlock('strength', [keep(a, 'pct_1rm', 85), keep(b, 'rpe', 8)])])] });
    expect(r.status).toBe(200);
    const rows = await itemRows(w, c.versionId);
    expect(rows[0]).toMatchObject({ change_state: 'confirmed', change_from: 78, change_to: 85, load_value: 85 });
    expect(rows[1]).toMatchObject({ change_state: 'pending' });
    expect(await auditRows(w, 'week.change_decision', c.versionId)).toEqual([{ decision: 'confirmed', count: 1 }]);
    expect(r.body.validation.pendingChangeCount).toBe(1);
  });
});
