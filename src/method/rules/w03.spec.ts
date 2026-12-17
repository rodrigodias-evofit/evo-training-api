import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';
import type { Intent } from '../types.js';

const vol = (v: number) => week([day(1, [item({ sets: v, reps: 1, load: { kind: 'pct_1rm', value: 67 } })])]);
const run = (intent: Intent, prev: number | null, cur: number) =>
  validateWeek(vol(cur), ctx({ intent, previousTree: prev === null ? null : vol(prev) })).warnings.filter(v => v.rule === 'W03');
beforeEach(resetIds);

describe('W03 DELOAD_VOLUME_OFF', () => {
  it('sem aviso: 100 para 55 (-45%)', () => { expect(run('deload', 100, 55)).toEqual([]); });
  it('com aviso: 100 para 80 (-20%)', () => {
    const v = run('deload', 100, 80);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'DELOAD_VOLUME_OFF', severity: 'warning', dayIndex: null, detail: { changePct: -20 } });
  });
  it('limites: -50,00% e -40,00% não avisam; -51% e -39% avisam', () => {
    expect(run('deload', 100, 50)).toEqual([]);
    expect(run('deload', 100, 60)).toEqual([]);
    expect(run('deload', 100, 49)).toHaveLength(1);
    expect(run('deload', 100, 61)).toHaveLength(1);
  });
  it('sem semana anterior ou com volume anterior zero não avisa; outras intenções não avisam', () => {
    expect(run('deload', null, 80)).toEqual([]);
    expect(run('deload', 0, 80)).toEqual([]);
    expect(run('progredir', 100, 80)).toEqual([]);
  });
  it('sets ou reps nulos valem 0 no volume', () => {
    const nul = week([day(1, [item({ sets: null, reps: 5 })])]);
    const r = validateWeek(nul, ctx({ intent: 'deload', previousTree: vol(100) })).warnings.filter(v => v.rule === 'W03');
    expect(r[0].detail).toMatchObject({ current: 0, changePct: -100 });
  });
  it('só conta itens do bloco strength', () => {
    const cur = week([day(1, [item({ sets: 55, reps: 1 }), item({ blockKind: 'metcon', sets: 99, reps: 99 })])]);
    expect(validateWeek(cur, ctx({ intent: 'deload', previousTree: vol(100) })).warnings.filter(v => v.rule === 'W03')).toEqual([]);
  });
});
