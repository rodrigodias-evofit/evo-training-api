/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-014, critério 5: a rota 52 (com e sem corpo) não escreve nada. Mesma resposta da gravação para o mesmo conteúdo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validationSchema } from '../../../src/modules/weeks/api/content.dto.js';
import { addExercise, bodyBlock, bodyDay, bodyItem, buildWeeksWorld, itemRows, newCase, put, seedTree, validate, versionRow, type WeeksWorld } from './world.js';
import { count } from '../harness.js';

let w: WeeksWorld;
let ex: string;
beforeAll(async () => { w = await buildWeeksWorld('rvnowrite'); ex = await addExercise(w); });
afterAll(async () => { await w?.close(); });

const snapshot = async (versionId: string) => ({
  version: await versionRow(w, versionId), items: await itemRows(w, versionId),
  days: await count(w, 'SELECT count(*) AS n FROM week_days WHERE version_id = $1', [versionId]),
  audit: await count(w, "SELECT count(*) AS n FROM audit_log WHERE action = 'week.change_decision'"),
});
const fourteenOf = () => ({ days: [bodyDay(1, [bodyBlock('accessory', Array.from({ length: 14 }, () => bodyItem(ex)))])] });

describe('rota 52 não escreve', () => {
  it('sem corpo: valida a árvore gravada e deixa revision, updated_at, árvore e auditoria como estavam', async () => {
    const c = await newCase(w);
    await seedTree(w, c.versionId, [{ dayIndex: 2, blocks: [{ kind: 'accessory', items: Array.from({ length: 14 }, () => ({ exerciseId: ex })) }] }]);
    const before = await snapshot(c.versionId);
    const r = await validate(w, c.versionId);
    expect(r.status).toBe(200);
    expect(() => validationSchema.parse(r.body)).not.toThrow();
    expect(r.body.errors.map((e: any) => e.rule)).toContain('R07');
    expect(await snapshot(c.versionId)).toEqual(before);
  });
  it('com corpo: valida a árvore enviada (14 linhas dão R07) sem gravá-la; a árvore gravada continua vazia', async () => {
    const c = await newCase(w);
    const before = await snapshot(c.versionId);
    const r = await validate(w, c.versionId, fourteenOf());
    expect(r.status).toBe(200);
    expect(r.body.errors.find((e: any) => e.rule === 'R07')).toMatchObject({ dayIndex: 1, detail: { part: 1, lines: 14 }, itemId: null });
    expect(r.body.ok).toBe(false);
    expect(await snapshot(c.versionId)).toEqual(before);
    expect(before.items).toEqual([]);
  });
  it('é a mesma resposta da gravação para o mesmo conteúdo (mesma função, mesmo contexto)', async () => {
    const c = await newCase(w);
    const dry = await validate(w, c.versionId, fourteenOf());
    const saved = await put(w, c.versionId, 1, fourteenOf());
    expect(saved.status).toBe(200);
    expect(saved.body.validation).toEqual(dry.body);
  });
  it('corpo com erro de forma: 400; exercício que a equipe não vê: 422; nada é gravado', async () => {
    const c = await newCase(w);
    const before = await snapshot(c.versionId);
    expect((await validate(w, c.versionId, { days: 'x' })).status).toBe(400);
    expect((await validate(w, c.versionId, { dias: [] })).status).toBe(400);
    const foreign = await addExercise(w, { team: w.B });
    const r = await validate(w, c.versionId, { days: [bodyDay(1, [bodyBlock('strength', [bodyItem(foreign)])])] });
    expect(r.status).toBe(422);
    expect(r.body.error.details).toEqual([{ exerciseId: foreign }]);
    expect(await snapshot(c.versionId)).toEqual(before);
  });
  it('item pendente da árvore gravada aparece como R12; no corpo, a carga editada o confirma', async () => {
    const c = await newCase(w);
    const [a] = await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex, loadKind: 'pct_1rm', loadValue: 80, origin: 'ai', change: { field: 'pct_1rm', from: 78, to: 80, state: 'pending' } }] }] }]);
    const stored = await validate(w, c.versionId);
    expect(stored.body.errors.filter((e: any) => e.rule === 'R12')).toHaveLength(1);
    expect(stored.body.errors.find((e: any) => e.rule === 'R12')).toMatchObject({ itemId: a, exerciseName: expect.any(String) });
    expect(stored.body.pendingChangeCount).toBe(1);
    const edited = await validate(w, c.versionId, { days: [bodyDay(1, [bodyBlock('strength', [bodyItem(ex, { id: a, loadKind: 'pct_1rm', loadValue: 82 })])])] });
    expect(edited.body.errors.filter((e: any) => e.rule === 'R12')).toHaveLength(0);
    expect(edited.body.pendingChangeCount).toBe(0);
    expect((await itemRows(w, c.versionId))[0]).toMatchObject({ change_state: 'pending', load_value: 80 });
  });
});
