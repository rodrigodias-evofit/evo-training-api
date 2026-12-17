// HIST-ET-014, critério 8: o texto do resumo tem o formato exato e os destaques saem sempre na mesma ordem (no máximo 5).
import { describe, expect, it } from 'vitest';
import type { ExerciseRef, WeekItem, WeekTree } from '../../../src/method/index.js';
import { buildChangeSummary } from '../../../src/modules/weeks/app/summary.js';
import { summaryText } from '../../../src/modules/weeks/domain/week-diff.js';

const ref = (code: string, namePt: string): ExerciseRef => ({ code, namePt, pattern: 'squat', kind: 'strength', isTechnique: false, highImpact: false, stressRegions: ['hip'], equipment: [], substitutes: {}, visible: true });
const item = (id: string, code: string, name: string, over: Partial<WeekItem> = {}): WeekItem => ({
  id, exercise: ref(code, name), blockKind: 'strength', part: 1, position: 0, sets: 3, reps: 5, durationSec: null, distanceM: null, calories: null,
  load: { kind: 'pct_1rm', value: 70 }, format: null, formatParams: {}, groupMode: 'solo', videoQuery: 'agachamento execucao', changeState: null, ...over,
});
const tree = (...days: Array<[number, WeekItem[]]>): WeekTree => ({ days: days.map(([dayIndex, items]) => ({ dayIndex, items })) });

describe('buildChangeSummary', () => {
  it('sem semana base, todos os itens são added e o texto segue o formato exato', () => {
    const cur = tree([1, [item('a', 'c1', 'Agachamento'), item('b', 'c2', 'Remada', { position: 1 })]]);
    const s = buildChangeSummary(null, cur);
    expect(s.counts).toEqual({ up: 0, down: 0, swapped: 0, added: 2, removed: 0, same: 0, format_order: 0 });
    expect(s.summaryText).toBe('Subiu: 0 · Desceu: 0 · Trocado: 0 · Adicionado: 2 · Removido: 0\nDia 1: Agachamento (adicionado)\nDia 1: Remada (adicionado)');
    expect(s.items.every((i) => i.category === 'added' && i.before === null && i.after !== null)).toBe(true);
  });

  const prev = tree(
    [1, [item('p1', 'a', 'Agachamento'), item('p2', 'b', 'Supino', { position: 1 }), item('p3', 'c', 'Remada', { position: 2 }), item('p4', 'd', 'Levantamento terra', { position: 3 })]],
    [2, [item('p5', 'e', 'Barra fixa'), item('p6', 'f', 'Afundo', { position: 1 }), item('p7', 'g', 'Prancha', { blockKind: 'accessory', position: 0 })]],
  );
  const cur = tree(
    [1, [item('c1', 'a', 'Agachamento', { load: { kind: 'pct_1rm', value: 74 } }), item('c2', 'b', 'Supino', { position: 1, load: { kind: 'pct_1rm', value: 66 } }), item('c3', 'x', 'Elevação pélvica', { position: 2 }), item('c4', 'd', 'Levantamento terra', { position: 3 })]],
    [2, [item('c5', 'e', 'Barra fixa'), item('c6', 'h', 'Avanço búlgaro', { position: 1 }), item('c7', 'i', 'Arremesso', { blockKind: 'metcon', position: 0 }), item('c8', 'j', 'Abdominal', { blockKind: 'metcon', position: 1 })]],
  );

  it('conta as 7 categorias e a soma bate com os itens', () => {
    const s = buildChangeSummary(prev, cur);
    expect(s.counts).toEqual({ up: 1, down: 1, swapped: 2, added: 2, removed: 1, same: 2, format_order: 0 });
    expect(Object.values(s.counts).reduce((a, b) => a + b, 0)).toBe(s.items.length);
    expect(Object.keys(s.counts).sort()).toEqual(['added', 'down', 'format_order', 'removed', 'same', 'swapped', 'up']);
  });
  it('destaques em ordem fixa (subiu, desceu, trocado, adicionado, removido; depois dia e nome), no máximo 5 linhas', () => {
    const s = buildChangeSummary(prev, cur);
    const [head, ...lines] = s.summaryText.split('\n');
    expect(head).toBe('Subiu: 1 · Desceu: 1 · Trocado: 2 · Adicionado: 2 · Removido: 1');
    expect(lines).toEqual([
      'Dia 1: Agachamento (subiu)',
      'Dia 1: Supino (desceu)',
      'Dia 1: Elevação pélvica (trocado)',
      'Dia 2: Avanço búlgaro (trocado)',
      'Dia 2: Abdominal (adicionado)', // 6 destaques existem (há mais um adicionado e um removido): só 5 saem
    ]);
  });
  it('a ordem não depende da ordem de entrada dos itens', () => {
    const base = buildChangeSummary(prev, cur);
    const shuffled = tree([2, [...cur.days[1]!.items].reverse()], [1, [...cur.days[0]!.items].reverse()]);
    // `position` é o que o motor usa para ordem: mantê-la e embaralhar só os arrays não muda o texto
    expect(buildChangeSummary(prev, shuffled).summaryText).toBe(base.summaryText);
  });
  it('sem destaque (tudo igual), só a linha de contagens', () => {
    const s = buildChangeSummary(prev, prev);
    expect(s.summaryText).toBe('Subiu: 0 · Desceu: 0 · Trocado: 0 · Adicionado: 0 · Removido: 0');
    expect(s.counts.same).toBe(7);
  });
  it('removed não tem itemId e leva o nome e os valores da base; swapped leva o nome que saiu', () => {
    const s = buildChangeSummary(prev, cur);
    const removed = s.items.find((i) => i.category === 'removed')!;
    expect(removed).toMatchObject({ itemId: null, exerciseName: 'Prancha', after: null, before: { loadKind: 'pct_1rm', loadValue: 70, sets: 3, reps: 5 } });
    expect(s.items.find((i) => i.category === 'swapped' && i.exerciseName === 'Elevação pélvica')).toMatchObject({ previousExerciseName: 'Remada', itemId: 'c3' });
  });
  it('o texto é cortado em 2000 caracteres no fim', () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ itemId: `i${i}`, dayIndex: 1, blockKind: 'strength', exerciseName: 'x'.repeat(900), previousExerciseName: null, category: 'added' as const, before: null, after: null }));
    const text = summaryText({ up: 0, down: 0, swapped: 0, added: 5, removed: 0, same: 0, format_order: 0 }, items);
    expect(text).toHaveLength(2000);
    expect(text.startsWith('Subiu: 0 · Desceu: 0 · Trocado: 0 · Adicionado: 5 · Removido: 0\nDia 1: ')).toBe(true);
  });
});
