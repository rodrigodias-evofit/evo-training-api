import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const many = (n: number, blockKind: 'accessory' | 'warmup' = 'accessory') =>
  Array.from({ length: n }, (_, i) => item({ blockKind, position: i, exercise: { code: `e${i}` }, load: { kind: 'none', value: null } }));
const warn = (n: number, extra = 0) => validateWeek(week([day(1, [...many(n), ...many(extra, 'warmup')])]), ctx()).warnings.filter(v => v.rule === 'W02');
beforeEach(resetIds);

describe('W02 PAGE_FULL', () => {
  it('sem aviso: 12 itens', () => { expect(warn(12)).toEqual([]); });
  it('com aviso: 13 itens', () => {
    const v = warn(13);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'PAGE_FULL', severity: 'warning', dayIndex: 1 });
  });
  it('limite: 14 itens não gera W02 (é a R07)', () => { expect(warn(14)).toEqual([]); });
  it('aquecimento não conta para os 13', () => { expect(warn(13, 5)).toHaveLength(1); expect(warn(12, 5)).toEqual([]); });
});
