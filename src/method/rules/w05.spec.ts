import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const rpe = { kind: 'rpe' as const, value: 7 };
const run = (marks: Record<string, number>, items = [item({ load: rpe })]) =>
  validateWeek(week([day(1, items)]), ctx({ marks })).warnings.filter(v => v.rule === 'W05');
beforeEach(resetIds);

describe('W05 NO_ONE_RM_MARK', () => {
  it('sem aviso: uma marca presente', () => { expect(run({ squat_back: 100 })).toEqual([]); });
  it('com aviso: nenhuma marca', () => {
    const v = run({});
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'NO_ONE_RM_MARK', severity: 'warning', dayIndex: null });
  });
  it('limite: marca zero conta como ausente; marca de exercício fora da árvore não vale', () => {
    expect(run({ squat_back: 0 })).toHaveLength(1);
    expect(run({ other: 100 })).toHaveLength(1);
  });
  it('basta uma marca entre vários exercícios de força', () => {
    const items = [item({ exercise: { code: 'a' }, load: rpe }), item({ exercise: { code: 'b' }, load: rpe })];
    expect(run({ b: 80 }, items)).toEqual([]);
  });
  it('sem item de força não avisa', () => {
    expect(run({}, [item({ blockKind: 'metcon', load: rpe })])).toEqual([]);
  });
});
