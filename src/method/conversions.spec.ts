import { describe, expect, it } from 'vitest';
import { duToSu, lbToKg, RPE_PCT_TABLE, RUN_EQUIVALENTS, SHUTTLE_FALLBACK } from './conversions.v1.js';

describe('conversions', () => {
  it('lbToKg usa a tabela e arredonda de 2,5 em 2,5', () => {
    expect([225, 155, 135, 95, 50].map(lbToKg)).toEqual([100, 70, 60, 42.5, 22.5]);
    expect(lbToKg(185)).toBe(85);
  });
  it('lbToKg recusa zero, negativo e não numérico', () => {
    expect(() => lbToKg(0)).toThrow('LB_INVALID');
    expect(() => lbToKg(-5)).toThrow('LB_INVALID');
    expect(() => lbToKg(Number.NaN)).toThrow('LB_INVALID');
  });
  it('duToSu', () => {
    expect(duToSu(40)).toBe(80);
    expect(duToSu(40, 1.5)).toBe(60);
  });
  it('equivalências e tabela RPE', () => {
    expect(RUN_EQUIVALENTS[400].bikeCal).toEqual([20, 15]);
    expect(RUN_EQUIVALENTS[800].rowM).toBeNull();
    expect(RUN_EQUIVALENTS[1000].doubleUnders).toBeNull();
    expect(RPE_PCT_TABLE.map(r => r.pct)).toEqual([70, 80, 85, 90]);
    expect(SHUTTLE_FALLBACK).toEqual(['shuttle_run', 'double_under', 'single_under']);
  });
});
