import { beforeEach, describe, expect, it } from 'vitest';
import { countByCategory, diffWeeks } from './diff.js';
import { day, item, resetIds, week } from './testing/fixtures.js';
import type { Load, WeekItem } from './types.js';

const pct = (value: number): Load => ({ kind: 'pct_1rm', value });
const it1 = (code: string, over: Partial<WeekItem> = {}) => item({ exercise: { code }, ...over });
beforeEach(resetIds);

describe('diffWeeks', () => {
  it('sem semana anterior: tudo added', () => {
    const w = week([day(1, [it1('a'), it1('b')]), day(2, [it1('c')])]);
    const d = diffWeeks(null, w);
    expect(d.map(x => x.category)).toEqual(['added', 'added', 'added']);
    expect(d.every(x => x.previousItemId === null)).toBe(true);
  });
  it('semana igual a ela mesma: tudo same', () => {
    const w = week([day(1, [it1('a'), it1('b')]), day(7, [it1('a')])]);
    expect(diffWeeks(w, w).every(x => x.category === 'same')).toBe(true);
    expect(diffWeeks(w, w)).toHaveLength(3);
  });
  it('subir carga com volume igual: up', () => {
    const prev = week([day(1, [it1('a')])]);
    const cur = week([day(1, [it1('a', { load: pct(85) })])]);
    expect(diffWeeks(prev, cur)[0]).toMatchObject({ category: 'up', itemId: 'i2', previousItemId: 'i1', dayIndex: 1 });
  });
  it('só subir volume: up; só descer volume: down', () => {
    const prev = week([day(1, [it1('a')])]);
    expect(diffWeeks(prev, week([day(1, [it1('a', { sets: 5 })])]))[0].category).toBe('up');
    expect(diffWeeks(prev, week([day(1, [it1('a', { sets: 3 })])]))[0].category).toBe('down');
  });
  it('carga e volume menores: down', () => {
    const prev = week([day(1, [it1('a')])]);
    expect(diffWeeks(prev, week([day(1, [it1('a', { load: pct(75), sets: 3 })])]))[0].category).toBe('down');
  });
  it('subir carga e descer volume: format_order', () => {
    const prev = week([day(1, [it1('a')])]);
    expect(diffWeeks(prev, week([day(1, [it1('a', { load: pct(85), sets: 3 })])]))[0].category).toBe('format_order');
  });
  it('mudar o tipo de carga é misto: format_order', () => {
    const prev = week([day(1, [it1('a')])]);
    expect(diffWeeks(prev, week([day(1, [it1('a', { load: { kind: 'rpe', value: 8 } })])]))[0].category).toBe('format_order');
  });
  it('campo de volume que existe só de um lado é misto', () => {
    const prev = week([day(1, [it1('a', { sets: null, reps: null, durationSec: 60 })])]);
    expect(diffWeeks(prev, week([day(1, [it1('a', { sets: null, reps: null, distanceM: 400 })])]))[0].category).toBe('format_order');
  });
  it('só mudar posição ou formato: format_order', () => {
    const prev = week([day(1, [it1('a')])]);
    expect(diffWeeks(prev, week([day(1, [it1('a', { position: 3 })])]))[0].category).toBe('format_order');
    expect(diffWeeks(prev, week([day(1, [it1('a', { format: 'amrap', formatParams: { minutes: 10 } })])]))[0].category).toBe('format_order');
  });
  it('mesmo formato com parâmetros em outra ordem é same', () => {
    const a = week([day(1, [it1('a', { format: 'intervals', formatParams: { everyMin: 3, times: 5 } })])]);
    const b = week([day(1, [it1('a', { format: 'intervals', formatParams: { times: 5, everyMin: 3 } })])]);
    expect(diffWeeks(a, b)[0].category).toBe('same');
  });
  it('trocar exercício no mesmo dia e bloco: swapped com os dois códigos', () => {
    const d = diffWeeks(week([day(1, [it1('a')])]), week([day(1, [it1('b')])]));
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ category: 'swapped', fromExerciseCode: 'a', toExerciseCode: 'b', itemId: 'i2', previousItemId: 'i1' });
  });
  it('mesmo exercício em outro bloco não é troca: é removed mais added', () => {
    const d = diffWeeks(week([day(1, [it1('a', { blockKind: 'metcon' })])]), week([day(1, [it1('a', { blockKind: 'accessory' })])]));
    expect(d.map(x => x.category).sort()).toEqual(['added', 'removed']);
  });
  it('mesmo exercício em outro dia não é casado: removed mais added', () => {
    const d = diffWeeks(week([day(1, [it1('a')])]), week([day(2, [it1('a')])]));
    expect(d.map(x => [x.category, x.dayIndex]).sort()).toEqual([['added', 2], ['removed', 1]]);
  });
  it('item novo: added; sumido: removed com itemId nulo', () => {
    const prev = week([day(1, [it1('a'), it1('b', { blockKind: 'cooldown' })])]);
    const cur = week([day(1, [it1('a'), it1('c', { blockKind: 'core' })])]);
    const d = diffWeeks(prev, cur);
    expect(d.find(x => x.category === 'added')).toMatchObject({ previousItemId: null });
    expect(d.find(x => x.category === 'removed')).toMatchObject({ itemId: null, previousItemId: 'i2' });
  });
  it('sobra no mesmo bloco: dois novos para um antigo = uma troca e um added', () => {
    const d = diffWeeks(week([day(1, [it1('a')])]), week([day(1, [it1('b', { position: 0 }), it1('c', { position: 1 })])]));
    expect(countByCategory(d)).toMatchObject({ swapped: 1, added: 1, removed: 0 });
  });
  it('compara por casamento, não por posição absoluta: inserir um item na frente não muda os outros', () => {
    const prev = week([day(1, [it1('a', { position: 0 }), it1('b', { position: 1 })])]);
    const cur = week([day(1, [it1('a', { position: 0 }), it1('b', { position: 1 })])]);
    const withNew = week([day(1, [it1('z', { blockKind: 'core', position: 0 }), ...cur.days[0].items])]);
    const d = diffWeeks(prev, withNew);
    expect(countByCategory(d)).toMatchObject({ same: 2, added: 1, swapped: 0 });
  });
  it('as 7 categorias num cenário só', () => {
    const prev = week([day(1, [
      it1('same'), it1('up'), it1('down'), it1('fo'), it1('old', { blockKind: 'accessory' }), it1('gone', { blockKind: 'cooldown' }),
    ])]);
    const cur = week([day(1, [
      it1('same'), it1('up', { load: pct(85) }), it1('down', { load: pct(75), sets: 3 }), it1('fo', { load: pct(85), sets: 3 }),
      it1('new', { blockKind: 'accessory' }), it1('fresh', { blockKind: 'core' }),
    ])]);
    expect(countByCategory(diffWeeks(prev, cur))).toEqual({ up: 1, down: 1, swapped: 1, added: 1, removed: 1, same: 1, format_order: 1 });
  });
  it('dias 1 a 7: dia só de um lado vira added ou removed', () => {
    const prev = week([day(1, [it1('a')]), day(7, [it1('b')])]);
    const cur = week([day(1, [it1('a')]), day(4, [it1('c')])]);
    const d = diffWeeks(prev, cur);
    expect(d.map(x => [x.dayIndex, x.category])).toEqual([[1, 'same'], [4, 'added'], [7, 'removed']]);
  });
  it('não altera as árvores de entrada', () => {
    const prev = week([day(1, [it1('a')])]);
    const cur = week([day(1, [it1('b')])]);
    const snap = JSON.stringify([prev, cur]);
    diffWeeks(prev, cur);
    expect(JSON.stringify([prev, cur])).toBe(snap);
  });
});

describe('countByCategory', () => {
  it('devolve as 7 chaves, zeradas quando vazio', () => {
    expect(countByCategory([])).toEqual({ up: 0, down: 0, swapped: 0, added: 0, removed: 0, same: 0, format_order: 0 });
  });
});
