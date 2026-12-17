/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-014, critério 8 (rota 53): contagem nas 7 categorias, base da diferença (L-104) e texto do resumo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffResponseSchema } from '../../../src/modules/weeks/api/content.dto.js';
import { count } from '../harness.js';
import { addExercise, buildWeeksWorld, diff, newCase, seedTree, type WeeksWorld } from './world.js';

let w: WeeksWorld;
let [e1, e2, e3, e4]: string[] = [];
beforeAll(async () => {
  w = await buildWeeksWorld('rvdiff');
  [e1, e2, e3, e4] = [await addExercise(w), await addExercise(w), await addExercise(w), await addExercise(w)] as string[];
});
afterAll(async () => { await w?.close(); });

const HEAD = /^Subiu: \d+ · Desceu: \d+ · Trocado: \d+ · Adicionado: \d+ · Removido: \d+(\n[^\n]+){0,5}$/;
const pct = (exerciseId: string, v: number) => ({ exerciseId, loadKind: 'pct_1rm', loadValue: v });

describe('rota 53', () => {
  it('sem base: tudo added, baseKind none, sem versão anterior, e a resposta segue o contrato', async () => {
    const c = await newCase(w);
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pct(e1, 70), pct(e2, 70)] }] }, { dayIndex: 4, blocks: [{ kind: 'core', items: [{ exerciseId: e3 }] }] }]);
    const r = await diff(w, c.versionId);
    expect(r.status).toBe(200);
    expect(() => diffResponseSchema.parse(r.body)).not.toThrow();
    expect(r.body).toMatchObject({ previousVersionId: null, baseKind: 'none', previousStartDate: null });
    expect(r.body.counts).toEqual({ up: 0, down: 0, swapped: 0, added: 3, removed: 0, same: 0, format_order: 0 });
    expect(r.body.items.every((i: any) => i.category === 'added' && i.before === null)).toBe(true);
    expect(r.body.summaryText).toMatch(HEAD);
    expect(r.body.summaryText.split('\n')[0]).toBe('Subiu: 0 · Desceu: 0 · Trocado: 0 · Adicionado: 3 · Removido: 0');
  });
  it('versão 1: a base é a semana publicada anterior; as 7 chaves existem e a soma bate com os itens', async () => {
    const c = await newCase(w, { previous: { days: [
      { dayIndex: 1, blocks: [{ kind: 'strength', items: [pct(e1, 70), pct(e2, 70), pct(e3, 70)] }] },
    ] } });
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pct(e1, 74), pct(e2, 66), pct(e4, 70)] }] }]); // e1 sobe, e2 desce, e3 sai e e4 entra (trocado)
    const r = await diff(w, c.versionId);
    const prev = (await w.admin.query("SELECT v.id, w.start_date::text AS d FROM week_versions v JOIN weeks w ON w.id = v.week_id WHERE w.athlete_id = $1 AND v.state = 'published'", [c.athleteId])).rows[0];
    expect(r.body).toMatchObject({ baseKind: 'previous_week', previousVersionId: prev.id, previousStartDate: prev.d });
    expect(Object.keys(r.body.counts).sort()).toEqual(['added', 'down', 'format_order', 'removed', 'same', 'swapped', 'up']);
    expect(r.body.counts).toMatchObject({ up: 1, down: 1, swapped: 1, added: 0, removed: 0 });
    expect(Object.values(r.body.counts).reduce((a: number, b: any) => a + b, 0)).toBe(r.body.items.length);
    const up = r.body.items.find((i: any) => i.category === 'up');
    expect(up).toMatchObject({ before: { loadKind: 'pct_1rm', loadValue: 70 }, after: { loadKind: 'pct_1rm', loadValue: 74 } });
    expect(r.body.items.find((i: any) => i.category === 'swapped').previousExerciseName).toEqual(expect.any(String));
    expect(r.body.summaryText).toMatch(HEAD);
    expect(r.body.summaryText.split('\n')).toHaveLength(4); // contagens + subiu + desceu + trocado
  });
  it('versão 2 em diante: a base é a versão anterior da mesma semana (a que o aluno viu), não a semana anterior', async () => {
    const c = await newCase(w, { state: 'published', previous: { days: [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pct(e1, 50)] }] }] } });
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pct(e1, 70)] }] }]);
    const v2 = (await w.admin.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by) VALUES ($1, $2, 2, 'draft', 'progredir', 'base', 'copy', 'previous', 'method-v1', $3) RETURNING id`,
      [w.A.tenantId, c.weekId, w.A.coachId],
    )).rows[0].id as string;
    await seedTree(w, v2, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [pct(e1, 72)] }] }]);
    const r = await diff(w, v2);
    expect(r.body).toMatchObject({ baseKind: 'previous_version', previousVersionId: c.versionId, previousStartDate: c.startDate });
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ category: 'up', before: { loadValue: 70 }, after: { loadValue: 72 } }); // contra 70 (versão 1), não contra 50 (semana anterior)
  });
  it('não escreve nada', async () => {
    const c = await newCase(w);
    const before = await count(w, 'SELECT count(*) AS n FROM audit_log');
    const rev = (await w.admin.query('SELECT revision, updated_at FROM week_versions WHERE id = $1', [c.versionId])).rows[0];
    await diff(w, c.versionId);
    expect((await w.admin.query('SELECT revision, updated_at FROM week_versions WHERE id = $1', [c.versionId])).rows[0]).toEqual(rev);
    expect(await count(w, 'SELECT count(*) AS n FROM audit_log')).toBe(before);
  });
});
