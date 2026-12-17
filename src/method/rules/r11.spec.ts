import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';
import type { GroupMode } from '../types.js';

const run = (reps: number | null, groupMode: GroupMode = 'trio') =>
  validateWeek(week([day(1, [item({ reps, groupMode })])]), ctx()).errors.filter(v => v.rule === 'R11');
beforeEach(resetIds);

describe('R11 TRIO_NOT_DIVISIBLE', () => {
  it('passa: 15 e 21', () => { expect(run(15)).toEqual([]); expect(run(21)).toEqual([]); });
  it('falha: 10 e 20', () => {
    for (const r of [10, 20]) {
      const v = run(r);
      expect(v, String(r)).toHaveLength(1);
      expect(v[0]).toMatchObject({ code: 'TRIO_NOT_DIVISIBLE', severity: 'error' });
    }
  });
  it('limite: 3 passa, 4 falha, reps nulo não dispara', () => {
    expect(run(3)).toEqual([]);
    expect(run(4)).toHaveLength(1);
    expect(run(null)).toEqual([]);
  });
  it('repetição não inteira em trio reprova', () => { expect(run(4.5)).toHaveLength(1); });
  it('solo e pair não são verificados', () => { expect(run(10, 'solo')).toEqual([]); expect(run(10, 'pair')).toEqual([]); });
});
