import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';
import type { Intent } from '../types.js';

const vol = (v: number) => week([day(1, [item({ sets: v, reps: 1, load: { kind: 'pct_1rm', value: 90 } })])]);
const run = (intent: Intent, prev: number | null, cur: number) =>
  validateWeek(vol(cur), ctx({ intent, previousTree: prev === null ? null : vol(prev) })).warnings.filter(v => v.rule === 'W04');
beforeEach(resetIds);

describe('W04 PEAK_VOLUME_UP', () => {
  it('sem aviso: 100 para 70', () => { expect(run('pico', 100, 70)).toEqual([]); });
  it('com aviso: 100 para 110', () => {
    const v = run('pico', 100, 110);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'PEAK_VOLUME_UP', severity: 'warning' });
  });
  it('limite: volume igual não avisa, +1 avisa', () => {
    expect(run('pico', 100, 100)).toEqual([]);
    expect(run('pico', 100, 101)).toHaveLength(1);
  });
  it('só avisa: nunca vira erro', () => {
    const r = validateWeek(vol(110), ctx({ intent: 'pico', previousPhase: 'progressao', previousTree: vol(100) }));
    expect(r.errors).toEqual([]);
  });
  it('sem semana anterior ou com outra intenção não avisa', () => {
    expect(run('pico', null, 110)).toEqual([]);
    expect(run('progredir', 100, 110)).toEqual([]);
  });
});
