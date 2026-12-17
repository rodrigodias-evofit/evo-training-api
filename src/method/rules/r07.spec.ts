import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';
import type { BlockKind, WeekItem } from '../types.js';

const many = (n: number, part: 1 | 2 = 1, blockKind: BlockKind = 'accessory') =>
  Array.from({ length: n }, (_, i) => item({ part, blockKind, position: i, exercise: { code: `e${i}` }, load: { kind: 'none', value: null } }));
const run = (items: WeekItem[]) => validateWeek(week([day(1, items)]), ctx());
beforeEach(resetIds);

describe('R07 PAGE_OVER_LIMIT', () => {
  it('passa: 12 itens', () => {
    expect(run(many(12)).errors.filter(v => v.rule === 'R07')).toEqual([]);
  });
  it('limite: 13 itens só gera o aviso W02', () => {
    const r = run(many(13));
    expect(r.errors.filter(v => v.rule === 'R07')).toEqual([]);
    expect(r.warnings.filter(v => v.rule === 'W02')).toHaveLength(1);
  });
  it('falha: 14 itens', () => {
    const v = run(many(14)).errors.filter(x => x.rule === 'R07');
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'PAGE_OVER_LIMIT', severity: 'error', dayIndex: 1, detail: { part: 1, lines: 14 } });
  });
  it('aquecimento não conta: 13 de aquecimento mais 13 itens não dispara', () => {
    expect(run([...many(13, 1, 'warmup'), ...many(13)]).errors.filter(v => v.rule === 'R07')).toEqual([]);
  });
  it('as partes 1 e 2 contam separadas', () => {
    expect(run([...many(13, 1), ...many(13, 2)]).errors.filter(v => v.rule === 'R07')).toEqual([]);
    expect(run([...many(14, 2)]).errors.filter(v => v.rule === 'R07')[0].detail.part).toBe(2);
  });
});
