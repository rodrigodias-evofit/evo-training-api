import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, EX, item, resetIds, week } from '../testing/fixtures.js';
import type { ExerciseRef, InjuryRef, Intent, Load } from '../types.js';

const inj = (region: InjuryRef['region'], active = true): InjuryRef => ({ region, pattern: null, active });
const rehab = (ex: ExerciseRef, load: Load, intent: Intent = 'readaptacao', injuries: InjuryRef[] = []) =>
  validateWeek(week([day(1, [item({ exercise: ex, load })])]), ctx({ intent, injuries, equipment: ['barbell', 'rack', 'pvc'] }))
    .errors.filter(v => v.rule === 'R04');
const none: Load = { kind: 'none', value: null };
beforeEach(resetIds);

describe('R04 REHAB_NO_PERCENT_OR_MAX, por item', () => {
  it('passa: carga none, RPE 6, exercício técnico, sem equipamento e sem impacto', () => {
    expect(rehab(EX.air_squat, none)).toEqual([]);
    expect(rehab(EX.air_squat, { kind: 'rpe', value: 6 })).toEqual([]);
    expect(rehab(EX.pvc_snatch_drill, none)).toEqual([]);
    expect(rehab(EX.mobility_flow, none)).toEqual([]);
  });
  it('falha: pct_1rm 60 (load)', () => {
    const v = rehab(EX.air_squat, { kind: 'pct_1rm', value: 60 });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'REHAB_NO_PERCENT_OR_MAX', severity: 'error', detail: { reason: 'load' } });
  });
  it('falha: kg (load)', () => {
    expect(rehab(EX.air_squat, { kind: 'kg', value: 20 })[0].detail.reason).toBe('load');
  });
  it('limite: RPE 8,5 passa, RPE 9 dispara (max)', () => {
    expect(rehab(EX.air_squat, { kind: 'rpe', value: 8.5 })).toEqual([]);
    expect(rehab(EX.air_squat, { kind: 'rpe', value: 9 })[0].detail.reason).toBe('max');
    expect(rehab(EX.air_squat, { kind: 'rpe', value: 10 })[0].detail.reason).toBe('max');
  });
  it('RPE sem valor conta como máximo', () => {
    expect(rehab(EX.air_squat, { kind: 'rpe', value: null })[0].detail.reason).toBe('max');
  });
  it('falha: exercício com barra e sem isTechnique (kind)', () => {
    expect(rehab(EX.back_squat, none)[0].detail.reason).toBe('kind');
  });
  it('falha: exercício de impacto sem equipamento (high_impact)', () => {
    for (const ex of [EX.burpee, EX.sprint, EX.double_under]) expect(rehab(ex, none)[0].detail.reason, ex.code).toBe('high_impact');
    expect(rehab(EX.box_jump, none)[0].detail.reason).toBe('kind');   // tem caixa e não é técnico
    expect(rehab(EX.power_clean, none)[0].detail.reason).toBe('kind');
  });
  it('exercício técnico com impacto também reprova', () => {
    expect(rehab({ ...EX.pvc_snatch_drill, highImpact: true }, none)[0].detail.reason).toBe('high_impact');
  });
  it('lesão ativa aplica as regras por item mesmo com intenção diferente (além da regra da semana)', () => {
    const v = rehab(EX.mobility_flow, { kind: 'pct_1rm', value: 50 }, 'progredir', [inj('other')]);
    expect(v.map(x => x.detail.reason).sort()).toEqual(['intent', 'load']);
  });
  it('sem lesão e com intenção comum, nada é verificado por item', () => {
    expect(rehab(EX.burpee, { kind: 'pct_1rm', value: 90 }, 'progredir')).toEqual([]);
  });
  it('lesão inativa não liga a regra', () => {
    expect(rehab(EX.burpee, { kind: 'pct_1rm', value: 90 }, 'progredir', [inj('knee', false)])).toEqual([]);
  });
});

describe('R04 por semana (L-58)', () => {
  const air = () => week([day(1, [item({ exercise: EX.air_squat, load: none }), item({ exercise: EX.push_up, load: none })])]);
  it('lesão ativa de qualquer região com intenção progredir: exatamente uma R04 de intent', () => {
    for (const region of ['shoulder', 'knee', 'other'] as const) {
      const v = validateWeek(air(), ctx({ intent: 'progredir', injuries: [inj(region)] })).errors.filter(x => x.rule === 'R04');
      expect(v, region).toHaveLength(1);
      expect(v[0]).toMatchObject({ dayIndex: null, itemId: null, detail: { reason: 'intent' } });
    }
  });
  it('lesão other com readaptacao: nem R03 nem R04', () => {
    const r = validateWeek(air(), ctx({ intent: 'readaptacao', injuries: [inj('other')] }));
    expect(r.errors.filter(x => x.rule === 'R03' || x.rule === 'R04')).toEqual([]);
  });
  it('sem lesão ativa a intenção não gera R04', () => {
    expect(validateWeek(air(), ctx({ intent: 'progredir' })).errors.filter(x => x.rule === 'R04')).toEqual([]);
  });
  it('semana vazia com lesão e intenção errada ainda dispara (na dúvida, bloqueia)', () => {
    const v = validateWeek(week([]), ctx({ intent: 'progredir', injuries: [inj('knee')] })).errors;
    expect(v.map(x => x.rule)).toEqual(['R04']);
  });
});
