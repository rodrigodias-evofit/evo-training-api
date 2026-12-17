import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const w = () => week([day(1, [item()])]);
const r02 = (c: ReturnType<typeof ctx>) => validateWeek(w(), c).errors.filter(v => v.rule === 'R02');
const injury = { region: 'shoulder' as const, pattern: null, active: true };
beforeEach(resetIds);

describe('R02 ONLY_DELOAD_AFTER_PEAK', () => {
  it('passa: pico seguido de deload', () => {
    expect(r02(ctx({ previousPhase: 'pico', intent: 'deload' }))).toEqual([]);
  });
  it('passa: pico seguido de readaptacao com lesão ativa', () => {
    expect(r02(ctx({ previousPhase: 'pico', intent: 'readaptacao', injuries: [injury] }))).toEqual([]);
  });
  it('falha: pico seguido de progredir', () => {
    const v = r02(ctx({ previousPhase: 'pico', intent: 'progredir' }));
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'ONLY_DELOAD_AFTER_PEAK', severity: 'error' });
  });
  it('falha: readaptacao sem lesão ativa depois do pico', () => {
    expect(r02(ctx({ previousPhase: 'pico', intent: 'readaptacao' }))).toHaveLength(1);
  });
  it('falha: readaptacao com lesão inativa depois do pico', () => {
    expect(r02(ctx({ previousPhase: 'pico', intent: 'readaptacao', injuries: [{ ...injury, active: false }] }))).toHaveLength(1);
  });
  it('limite: pico depois de pico é da R01, não da R02', () => {
    expect(r02(ctx({ previousPhase: 'pico', intent: 'pico' }))).toEqual([]);
  });
  it('limite: outras fases anteriores não disparam', () => {
    for (const p of ['base', 'progressao', 'deload', 'recomeco', 'readaptacao', null] as const) {
      expect(r02(ctx({ previousPhase: p, intent: 'segurar' }))).toEqual([]);
    }
  });
});
