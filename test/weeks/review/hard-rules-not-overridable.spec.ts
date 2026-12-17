/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-014, critério 6: as 12 regras duras e os 5 avisos aparecem pela `rule` e pelo `code` do motor (um caso por linha de RULES);
// os limites de página são 14 (erro), 13 (aviso) e 12 (nada); nenhuma rota aceita exceção para regra dura.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RULES, validateWeek, type AthleteContext, type ExerciseRef, type WeekTree } from '../../../src/method/index.js';
import { addExercise, bodyBlock, bodyDay, bodyItem, buildWeeksWorld, itemRows, newCase, put, seedTree, validate, versionRow, type Case, type WeeksWorld } from './world.js';

let w: WeeksWorld;
let ex: string; // exercício comum
beforeAll(async () => { w = await buildWeeksWorld('rvrules'); ex = await addExercise(w); });
afterAll(async () => { await w?.close(); });

const days = (...ds: unknown[]) => ({ days: ds });
const many = (n: number, over: Record<string, unknown> = {}) => Array.from({ length: n }, () => bodyItem(ex, over));
const strengthDay = (dayIndex: number, exerciseId: string, over: Record<string, unknown> = {}) => bodyDay(dayIndex, [bodyBlock('strength', [bodyItem(exerciseId, over)])]);

/** Um caso por regra: monta o cenário e devolve a rota 52 já chamada. Regras que o banco não deixa construir (R09, R11) ficam fora daqui. */
const scenarios: Record<string, () => Promise<any>> = {
  R01: async () => validate(w, (await newCase(w, { intent: 'pico', previous: { phase: 'pico' } })).versionId),
  R02: async () => validate(w, (await newCase(w, { intent: 'progredir', previous: { phase: 'pico' } })).versionId),
  R03: async () => {
    const knee = await addExercise(w, { regions: ['knee'] });
    return validate(w, (await newCase(w, { health: true, injuryRegion: 'knee' })).versionId, days(strengthDay(1, knee)));
  },
  R04: async () => validate(w, (await newCase(w, { intent: 'readaptacao' })).versionId, days(strengthDay(1, ex, { loadKind: 'pct_1rm', loadValue: 70 }))),
  R05: async () => validate(w, (await newCase(w)).versionId, days(strengthDay(1, await addExercise(w, { equipment: ['barbell'] })))),
  R06: async () => validate(w, (await newCase(w)).versionId, days(strengthDay(1, ex), strengthDay(3, ex), strengthDay(5, ex))),
  R07: async () => validate(w, (await newCase(w)).versionId, days(bodyDay(1, [bodyBlock('accessory', many(14))]))),
  R08: async () => validate(w, (await newCase(w)).versionId, days(strengthDay(1, ex, { loadKind: 'pct_1rm', loadValue: 80 }))),
  R10: async () => {
    const c = await newCase(w);
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: await addExercise(w, { archived: true }) }] }] }]);
    return validate(w, c.versionId);
  },
  R12: async () => {
    const c = await newCase(w);
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex, loadKind: 'rpe', loadValue: 8, origin: 'ai', change: { field: 'rpe', from: 7, to: 8, state: 'pending' } }] }] }]);
    return validate(w, c.versionId);
  },
  W01: async () => validate(w, (await newCase(w, { intent: 'pico' })).versionId, days(strengthDay(1, ex, { loadKind: 'pct_1rm', loadValue: 70 }))),
  W02: async () => validate(w, (await newCase(w)).versionId, days(bodyDay(1, [bodyBlock('accessory', many(13))]))),
  W03: async () => validate(w, (await newCase(w, { intent: 'deload', previous: { days: [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex }] }] }] } })).versionId, days()),
  W04: async () => validate(w, (await newCase(w, { intent: 'pico', previous: { days: [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex }] }] }] } })).versionId, days(strengthDay(1, ex, { sets: 5, reps: 5 }))),
  W05: async () => validate(w, (await newCase(w)).versionId, days(strengthDay(1, ex))),
};

describe('as 17 regras do motor aparecem na rota 52 (um caso por linha de RULES)', () => {
  it.each(RULES.map((r) => [r.id, r] as const))('%s', async (id, rule) => {
    const scenario = scenarios[id];
    if (!scenario) {
      // R09 e R11 não são alcançáveis pela API: o catálogo só guarda consulta de vídeo válida (CHECK) e a árvore da API é sempre de grupo "solo".
      // O motor é conferido direto, com o título que a resposta devolveria.
      expect(['R09', 'R11']).toContain(id);
      const ref = (over: Partial<ExerciseRef>): ExerciseRef => ({ code: 'x', namePt: 'Exercicio Exemplo', pattern: 'squat', kind: 'strength', isTechnique: false, highImpact: false, stressRegions: ['hip'], equipment: [], substitutes: {}, visible: true, ...over });
      const item = (over: Record<string, unknown>) => ({ id: 'i1', exercise: ref({}), blockKind: 'strength', part: 1, position: 0, sets: 3, reps: 5, durationSec: null, distanceM: null, calories: null, load: { kind: 'none', value: null }, format: null, formatParams: {}, groupMode: 'solo', videoQuery: 'agachamento execucao', changeState: null, ...over });
      const tree = (over: Record<string, unknown>): WeekTree => ({ days: [{ dayIndex: 1, items: [item(over) as any] }] });
      const ctx: AthleteContext = { intent: 'progredir', previousPhase: null, previousTree: null, injuries: [], equipment: [], marks: {} };
      const got = validateWeek(tree(id === 'R09' ? { videoQuery: 'texto sem sufixo' } : { groupMode: 'trio', reps: 4 }), ctx).errors.find((e) => e.rule === id);
      expect(got).toMatchObject({ rule: id, code: rule.code, severity: 'error' });
      return;
    }
    const r = await scenario();
    expect(r.status).toBe(200);
    const list = rule.severity === 'error' ? r.body.errors : r.body.warnings;
    const hit = list.find((v: any) => v.rule === id);
    expect(hit, `${id} em ${rule.severity === 'error' ? 'errors' : 'warnings'}`).toBeDefined();
    expect(hit).toMatchObject({ rule: id, code: rule.code, severity: rule.severity, title: rule.titlePt });
    expect(r.body.ok).toBe(r.body.errors.length === 0);
    expect(r.text).not.toMatch(/injuryRegion|knee|joelho/); // a região da lesão nunca sai
  });
});

describe('limites da página (14, 13 e 12 linhas)', () => {
  const page = async (n: number) => (await validate(w, (await newCase(w)).versionId, days(bodyDay(1, [bodyBlock('accessory', many(n))])))).body;
  it('14: R07 em errors; 13: sem erro e W02 em warnings; 12: nenhum dos dois', async () => {
    const [p14, p13, p12] = [await page(14), await page(13), await page(12)];
    expect(p14.errors.map((e: any) => e.rule)).toContain('R07');
    expect(p14.rowsPerDay).toEqual([{ dayIndex: 1, part: 1, rows: 14, max: 13 }]);
    expect(p13.errors.map((e: any) => e.rule)).not.toContain('R07');
    expect(p13.warnings.map((e: any) => e.rule)).toContain('W02');
    expect(p12.errors.map((e: any) => e.rule)).not.toContain('R07');
    expect(p12.warnings.map((e: any) => e.rule)).not.toContain('W02');
  });
  it('aquecimento não conta como linha', async () => {
    const r = await validate(w, (await newCase(w)).versionId, days(bodyDay(1, [bodyBlock('warmup', many(14)), bodyBlock('accessory', many(3))])));
    expect(r.body.rowsPerDay).toEqual([{ dayIndex: 1, part: 1, rows: 3, max: 13 }]);
    expect(r.body.errors.map((e: any) => e.rule)).not.toContain('R07');
  });
});

describe('saídas que a resposta oferece', () => {
  it('R05 com substituto traz "Troque por {nome}."; sem substituto não traz sugestão; R07 e W02 trazem o corte', async () => {
    const sub = await addExercise(w);
    const withSub = await addExercise(w, { equipment: ['barbell'] });
    const noSub = await addExercise(w, { equipment: ['barbell'] });
    await w.admin.query('INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id) VALUES ($1, $2, $3, $4)', [w.A.tenantId, withSub, 'barbell', sub]);
    const c = await newCase(w);
    const r = await validate(w, c.versionId, days(bodyDay(1, [bodyBlock('strength', [bodyItem(withSub), bodyItem(noSub)])])));
    const r05 = r.body.errors.filter((e: any) => e.rule === 'R05');
    const name = (await w.admin.query('SELECT name_pt FROM exercises WHERE id = $1', [sub])).rows[0].name_pt;
    expect(r05.map((e: any) => e.suggestion).sort()).toEqual([`Troque por ${name}.`, null].sort());
    const full = await validate(w, (await newCase(w)).versionId, days(bodyDay(1, [bodyBlock('accessory', many(14))]), bodyDay(2, [bodyBlock('accessory', many(13))])));
    for (const v of [...full.body.errors.filter((e: any) => e.rule === 'R07'), ...full.body.warnings.filter((e: any) => e.rule === 'W02')]) {
      expect(v.suggestion).toBe('Corte um acessório ou divida o dia em Parte 1 e Parte 2.');
    }
  });
});

describe('nenhuma rota aceita exceção para regra dura', () => {
  const extras = [{ override: true }, { overrides: ['R07'] }, { ignoreRules: ['R07'] }, { confirmedWarnings: ['W02'] }, { exceptions: [] }];
  it.each(extras.map((e) => [Object.keys(e)[0]!, e] as const))('campo %s no corpo das rotas 51 e 52: 400 e nada é gravado', async (_name, extra) => {
    const c: Case = await newCase(w);
    const body = { ...days(bodyDay(1, [bodyBlock('accessory', many(14))])), ...extra };
    const a = await put(w, c.versionId, 1, body);
    const b = await validate(w, c.versionId, body);
    expect([a.status, b.status]).toEqual([400, 400]);
    expect((await versionRow(w, c.versionId)).revision).toBe(1);
    expect(await itemRows(w, c.versionId)).toEqual([]);
  });
  it('dentro de um item: campo override também é recusado', async () => {
    const c = await newCase(w);
    const r = await put(w, c.versionId, 1, days(bodyDay(1, [bodyBlock('accessory', [bodyItem(ex, { override: true })])])));
    expect(r.status).toBe(400);
  });
});
