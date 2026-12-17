// HIST-ET-015: resumo de mudanças (mesmo molde da HIST-ET-014). Sem base, tudo é adicionado; no máximo 5 destaques em ordem fixa.
import { describe, expect, it } from 'vitest';
import type { ExerciseRef, WeekItem, WeekTree } from '../../../src/method/index.js';
import { buildChangeSummary } from '../../../src/modules/weeks/index.js';

const ref = (code: string, namePt: string): ExerciseRef => ({ code, namePt, pattern: 'squat', kind: 'strength', isTechnique: false, highImpact: false, stressRegions: [], equipment: [], substitutes: {}, visible: true });
const item = (id: string, code: string, name: string, o: Partial<WeekItem> = {}): WeekItem => ({
  id, exercise: ref(code, name), blockKind: 'strength', part: 1, position: 0, sets: 3, reps: 8, durationSec: null, distanceM: null, calories: null, load: { kind: 'rpe', value: 7 },
  format: null, formatParams: {}, groupMode: 'solo', videoQuery: 'x execucao', changeState: null, ...o,
});
const week = (...days: Array<[number, WeekItem[]]>): WeekTree => ({ days: days.map(([dayIndex, items]) => ({ dayIndex, items })) });

describe('buildChangeSummary', () => {
  it('sem semana base: tudo adicionado, com o cabeçalho exato e os destaques ordenados', () => {
    const r = buildChangeSummary(null, week([1, [item('a', 'c1', 'Remada')]], [2, [item('b', 'c2', 'Agachamento')]]));
    expect(r.counts).toMatchObject({ added: 2, up: 0, down: 0, swapped: 0, removed: 0 });
    expect(r.summaryText).toBe('Subiu: 0 · Desceu: 0 · Trocado: 0 · Adicionado: 2 · Removido: 0\nDia 1: Remada (adicionado)\nDia 2: Agachamento (adicionado)');
    expect(r.items.map((i) => i.exerciseName)).toEqual(['Remada', 'Agachamento']);
  });
  it('subiu, desceu, trocado e removido, nesta ordem de peso; removido usa o nome do item anterior', () => {
    const prev = week([1, [item('p1', 'c1', 'Remada', { load: { kind: 'rpe', value: 6 } }), item('p2', 'c2', 'Agachamento', { position: 1, load: { kind: 'rpe', value: 8 } }), item('p3', 'c3', 'Supino', { position: 2, blockKind: 'accessory' })]]);
    const cur = week([1, [item('c1', 'c1', 'Remada', { load: { kind: 'rpe', value: 7 } }), item('c2', 'c2', 'Agachamento', { position: 1, load: { kind: 'rpe', value: 7 } })]]);
    const r = buildChangeSummary(prev, cur);
    expect(r.counts).toMatchObject({ up: 1, down: 1, removed: 1 });
    expect(r.summaryText.split('\n')).toEqual([
      'Subiu: 1 · Desceu: 1 · Trocado: 0 · Adicionado: 0 · Removido: 1', 'Dia 1: Remada (subiu)', 'Dia 1: Agachamento (desceu)', 'Dia 1: Supino (removido)',
    ]);
  });
  it('no máximo 5 linhas de destaque', () => {
    const items = Array.from({ length: 8 }, (_, i) => item(`i${i}`, `c${i}`, `Ex ${i}`, { position: i }));
    const lines = buildChangeSummary(null, week([1, items])).summaryText.split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain('Adicionado: 8');
  });
  it('limite de 2000 caracteres', () => {
    const items = Array.from({ length: 5 }, (_, i) => item(`i${i}`, `c${i}`, 'x'.repeat(500) + i, { position: i }));
    expect(buildChangeSummary(null, week([1, items])).summaryText.length).toBeLessThanOrEqual(2000);
  });
});
