import { beforeEach, describe, expect, it } from 'vitest';
import { normalizeLoads } from './normalize.js';
import { validateWeek } from './validate.js';
import { ctx, day, item, resetIds, week } from './testing/fixtures.js';
import type { WeekTree } from './types.js';

const pct = (value: number | null, code = 'squat_back') => item({ exercise: { code }, load: { kind: 'pct_1rm', value } });
const deepFreeze = <T>(o: T): T => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const firstLoad = (t: WeekTree) => t.days[0].items[0].load;
beforeEach(resetIds);

describe('normalizeLoads', () => {
  it('80 sem marca vira RPE 7,5 com reteste recomendado', () => {
    expect(firstLoad(normalizeLoads(week([day(1, [pct(80)])]), { marks: {} }))).toEqual({ kind: 'rpe', value: 7.5, retestRecommended: true });
  });
  it('72 vira 5,5; 83 vira 8; 88 vira 9', () => {
    for (const [p, r] of [[72, 5.5], [83, 8], [88, 9]] as const) {
      expect(firstLoad(normalizeLoads(week([day(1, [pct(p)])]), { marks: {} })).value, String(p)).toBe(r);
    }
  });
  it('marca zero ou negativa conta como ausente', () => {
    expect(firstLoad(normalizeLoads(week([day(1, [pct(80)])]), { marks: { squat_back: 0 } })).kind).toBe('rpe');
    expect(firstLoad(normalizeLoads(week([day(1, [pct(80)])]), { marks: { squat_back: -1 } })).kind).toBe('rpe');
  });
  it('percentual sem valor vira RPE sem valor: o motor não inventa carga', () => {
    expect(firstLoad(normalizeLoads(week([day(1, [pct(null)])]), { marks: {} })).value).toBeNull();
  });
  it('com marca, não muda', () => {
    expect(firstLoad(normalizeLoads(week([day(1, [pct(80)])]), { marks: { squat_back: 100 } }))).toEqual({ kind: 'pct_1rm', value: 80 });
  });
  it('outros tipos de carga não mudam', () => {
    const t = week([day(1, [item({ load: { kind: 'kg', value: 50 } }), item({ load: { kind: 'rpe', value: 7 } }), item({ load: { kind: 'none', value: null } })])]);
    expect(normalizeLoads(t, { marks: {} })).toEqual(t);
  });
  it('não altera a árvore de entrada (congelada) e devolve cópia nova', () => {
    const t = deepFreeze(week([day(1, [pct(80)])]));
    const out = normalizeLoads(t, { marks: {} });
    expect(out).not.toBe(t);
    expect(out.days[0]).not.toBe(t.days[0]);
    expect(out.days[0].items[0].exercise).not.toBe(t.days[0].items[0].exercise);
    expect(t.days[0].items[0].load).toEqual({ kind: 'pct_1rm', value: 80 });
  });
  it('depois da normalização a R08 nunca dispara', () => {
    const t = week([day(1, [pct(80), pct(90, 'other_lift'), pct(null, 'third')])]);
    const c = ctx({ marks: {} });
    expect(validateWeek(t, c).errors.filter(v => v.rule === 'R08')).toHaveLength(3);
    expect(validateWeek(normalizeLoads(t, c), c).errors.filter(v => v.rule === 'R08')).toEqual([]);
  });
});
