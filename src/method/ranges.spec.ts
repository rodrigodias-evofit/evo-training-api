import { describe, expect, it } from 'vitest';
import { METHOD_VERSION, PCT_TO_RPE, RANGES, round2 } from './ranges.v1.js';
import { validateWeek } from './validate.js';
import { ctx, day, item, week } from './testing/fixtures.js';

describe('ranges.v1', () => {
  it('versão e faixas do método', () => {
    expect(METHOD_VERSION).toBe('method-v1');
    expect(RANGES.progressPctRelative).toEqual({ min: 2, max: 4 });
    expect(RANGES.peakPct).toEqual({ min: 86, max: 92 });
    expect(RANGES.deloadPct).toEqual({ min: 65, max: 70 });
    expect(RANGES.deloadVolumeChangePct).toEqual({ min: -50, max: -40 });
    expect(RANGES.pageFullLines).toBe(13);
    expect(RANGES.pageBlockLines).toBe(14);
    expect(RANGES.rehabMaxRpeExclusive).toBe(9);
    expect(RANGES.retestAfterDays).toBe(90);
  });
  it('round2 arredonda a duas casas', () => {
    expect(round2(1.875)).toBe(1.88);
    expect(round2(4.125)).toBe(4.13);
    expect(round2(3.0000000000000027)).toBe(3);
  });
  it('PCT_TO_RPE nos limites', () => {
    const cases: [number, number][] = [[70, 5.5], [72, 5.5], [73, 7.5], [80, 7.5], [82, 7.5], [83, 8], [85, 8], [87, 8], [88, 9], [90, 9]];
    for (const [p, r] of cases) expect(PCT_TO_RPE(p), String(p)).toBe(r);
  });
  it('sem round2 as bordas de W01 errariam: 80 para 83,2 (+4,00%) e 81,6 (+2,00%) não avisam', () => {
    const prev = week([day(1, [item({ load: { kind: 'pct_1rm', value: 80 } })])]);
    for (const v of [81.6, 83.2]) {
      const cur = week([day(1, [item({ load: { kind: 'pct_1rm', value: v } })])]);
      expect(validateWeek(cur, ctx({ previousTree: prev })).warnings.filter(w => w.rule === 'W01'), String(v)).toEqual([]);
    }
  });
});
