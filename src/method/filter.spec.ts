import { describe, expect, it } from 'vitest';
import { filterExercises } from './filter.js';
import { EX } from './testing/fixtures.js';
import type { ExerciseRef, InjuryRef, Intent } from './types.js';

const inj = (region: InjuryRef['region'], extra: Partial<InjuryRef> = {}): InjuryRef => ({ region, pattern: null, active: true, ...extra });
const ALL = ['barbell', 'wall_ball', 'rings', 'box', 'pvc'];
const run = (catalog: ExerciseRef[], injuries: InjuryRef[] = [], intent: Intent = 'progredir', equipment = ALL) =>
  filterExercises(catalog, { intent, injuries, equipment });
const reasons = (r: ReturnType<typeof run>) => Object.fromEntries(r.removed.map(x => [x.code, x.reason]));

describe('filterExercises', () => {
  it('sem lesão e com equipamento: tudo passa, na ordem de entrada', () => {
    const cat = [EX.thruster, EX.air_squat, EX.push_up];
    const r = run(cat);
    expect(r.allowed.map(e => e.code)).toEqual(['thruster', 'air_squat', 'push_up']);
    expect(r.removed).toEqual([]);
    expect(r.manualPlanRequired).toBe(false);
  });
  it('not_visible vem antes de qualquer outro motivo', () => {
    expect(reasons(run([{ ...EX.thruster, visible: false }], [inj('shoulder')]))).toEqual({ thruster: 'not_visible' });
  });
  it('lesão shoulder remove os 8 exercícios de ombro e mantém air_squat', () => {
    const cat = [EX.thruster, EX.power_snatch, EX.squat_snatch, EX.wall_ball, EX.burpee, EX.ring_dip, EX.handstand_hold, EX.handstand_push_up, EX.air_squat];
    const r = run(cat, [inj('shoulder')], 'readaptacao');
    expect(r.allowed.map(e => e.code)).toEqual(['air_squat']);
    expect(Object.values(reasons(r)).every(x => x === 'injured_region')).toBe(true);
  });
  it('lesão knee remove cinco e mantém push_up', () => {
    const r = run([EX.box_jump, EX.run_outdoor, EX.back_squat, EX.air_squat, EX.walking_lunge, EX.push_up], [inj('knee')], 'readaptacao');
    expect(r.allowed.map(e => e.code)).toEqual(['push_up']);
  });
  it('injured_pattern: lesão hip com padrão hinge', () => {
    const hinge = { ...EX.deadlift, stressRegions: ['lower_back' as const] };
    expect(reasons(run([hinge], [inj('hip', { pattern: 'hinge' })], 'readaptacao'))).toEqual({ deadlift: 'injured_pattern' });
  });
  it('no_region: sem regiões com lesão ativa sai; sem lesão fica', () => {
    expect(reasons(run([EX.unclassified], [inj('shoulder')], 'readaptacao'))).toEqual({ unclassified: 'no_region' });
    expect(run([EX.unclassified]).allowed).toHaveLength(1);
  });
  it('lesão inativa não remove nada', () => {
    expect(run([EX.thruster], [inj('shoulder', { active: false })]).allowed).toHaveLength(1);
  });
  it('união de duas lesões', () => {
    const r = run([EX.thruster, EX.box_jump, EX.mobility_flow, EX.push_up], [inj('shoulder'), inj('knee')], 'readaptacao');
    expect(r.allowed.map(e => e.code)).toEqual(['mobility_flow']);
  });
  it('equipment: falta de equipamento', () => {
    expect(reasons(run([EX.thruster], [], 'progredir', []))).toEqual({ thruster: 'equipment' });
  });
  it('rehab_kind e high_impact em readaptacao, nos motivos certos', () => {
    const r = run([EX.back_squat, EX.burpee, EX.sprint, EX.double_under, EX.air_squat, EX.pvc_snatch_drill, EX.mobility_flow], [], 'readaptacao');
    expect(reasons(r)).toEqual({ back_squat: 'rehab_kind', burpee: 'high_impact', sprint: 'high_impact', double_under: 'high_impact' });
    expect(r.allowed.map(e => e.code)).toEqual(['air_squat', 'pvc_snatch_drill', 'mobility_flow']);
  });
  it('box_jump e power_clean com equipamento saem por rehab_kind (vem antes de high_impact)', () => {
    expect(reasons(run([EX.box_jump, EX.power_clean], [], 'readaptacao'))).toEqual({ box_jump: 'rehab_kind', power_clean: 'rehab_kind' });
  });
  it('exercício técnico com impacto sai por high_impact', () => {
    expect(reasons(run([{ ...EX.pvc_snatch_drill, highImpact: true }], [], 'readaptacao'))).toEqual({ pvc_snatch_drill: 'high_impact' });
  });
  it('lesão ativa liga as regras de readaptação mesmo com outra intenção', () => {
    expect(reasons(run([EX.burpee, EX.back_squat], [inj('neck')], 'progredir'))).toMatchObject({ back_squat: 'rehab_kind' });
  });
  it('sem readaptação e sem lesão, impacto e barra passam', () => {
    expect(run([EX.burpee, EX.back_squat]).allowed).toHaveLength(2);
  });
  it('lesão other: manualPlanRequired, allowed vazio e todos com manual_plan', () => {
    const r = run([EX.air_squat, EX.mobility_flow, { ...EX.thruster, visible: false }], [inj('other')], 'readaptacao');
    expect(r.manualPlanRequired).toBe(true);
    expect(r.allowed).toEqual([]);
    expect(r.removed).toEqual([
      { code: 'air_squat', reason: 'manual_plan' }, { code: 'mobility_flow', reason: 'manual_plan' }, { code: 'thruster', reason: 'manual_plan' },
    ]);
  });
  it('lesão other inativa não exige semana manual', () => {
    const r = run([EX.air_squat], [inj('other', { active: false })]);
    expect(r.manualPlanRequired).toBe(false);
    expect(r.allowed).toHaveLength(1);
  });
  it('lesão other junto com outra lesão ainda exige semana manual', () => {
    expect(run([EX.air_squat], [inj('knee'), inj('other')]).manualPlanRequired).toBe(true);
  });
  it('não altera a entrada', () => {
    const cat = Object.freeze([Object.freeze({ ...EX.thruster })]) as unknown as ExerciseRef[];
    const injuries = Object.freeze([Object.freeze(inj('shoulder'))]) as unknown as InjuryRef[];
    expect(() => run(cat, injuries)).not.toThrow();
  });
});
