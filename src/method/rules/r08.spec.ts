import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const run = (marks: Record<string, number>, kind: 'pct_1rm' | 'rpe' = 'pct_1rm') =>
  validateWeek(week([day(1, [item({ load: { kind, value: 80 } })])]), ctx({ marks })).errors.filter(v => v.rule === 'R08');
beforeEach(resetIds);

describe('R08 NO_ONE_RM_FOR_PERCENT', () => {
  it('passa: pct_1rm 80 com marca 100', () => { expect(run({ squat_back: 100 })).toEqual([]); });
  it('falha: pct_1rm 80 sem marca', () => {
    const v = run({});
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'NO_ONE_RM_FOR_PERCENT', severity: 'error', dayIndex: 1 });
  });
  it('limite: marca 0, negativa ou de outro exercício conta como ausente', () => {
    expect(run({ squat_back: 0 })).toHaveLength(1);
    expect(run({ squat_back: -5 })).toHaveLength(1);
    expect(run({ other: 100 })).toHaveLength(1);
  });
  it('limite: marca 0,5 vale', () => { expect(run({ squat_back: 0.5 })).toEqual([]); });
  it('RPE não precisa de marca', () => { expect(run({}, 'rpe')).toEqual([]); });
});
