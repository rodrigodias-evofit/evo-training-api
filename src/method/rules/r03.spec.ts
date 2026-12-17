import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, EX, item, resetIds, week } from '../testing/fixtures.js';
import type { ExerciseRef, InjuryRef, Intent } from '../types.js';

const inj = (region: InjuryRef['region'], extra: Partial<InjuryRef> = {}): InjuryRef => ({ region, pattern: null, active: true, ...extra });
const run = (ex: ExerciseRef, injuries: InjuryRef[], intent: Intent = 'readaptacao') =>
  validateWeek(week([day(1, [item({ exercise: ex, blockKind: 'warmup' })])]), ctx({ injuries, intent })).errors.filter(v => v.rule === 'R03');
beforeEach(resetIds);

describe('R03 INJURY_CONFLICT', () => {
  it('passa: lesão shoulder, air_squat', () => {
    expect(run(EX.air_squat, [inj('shoulder')])).toEqual([]);
  });
  it('falha: lesão shoulder reprova os 8 exercícios que carregam o ombro', () => {
    for (const ex of [EX.thruster, EX.power_snatch, EX.squat_snatch, EX.wall_ball, EX.burpee, EX.ring_dip, EX.handstand_hold, EX.handstand_push_up]) {
      const v = run(ex, [inj('shoulder')]);
      expect(v, ex.code).toHaveLength(1);
      expect(v[0]).toMatchObject({ code: 'INJURY_CONFLICT', severity: 'error', detail: { reason: 'region', injuryRegion: 'shoulder' } });
    }
  });
  it('lesão knee reprova box_jump, run_outdoor, back_squat, air_squat e walking_lunge, mas não push_up', () => {
    for (const ex of [EX.box_jump, EX.run_outdoor, EX.back_squat, EX.air_squat, EX.walking_lunge]) expect(run(ex, [inj('knee')]), ex.code).toHaveLength(1);
    expect(run(EX.push_up, [inj('knee')])).toEqual([]);
  });
  it('lesão hip com padrão hinge reprova por pattern um exercício sem hip nas regiões', () => {
    const hinge = { ...EX.deadlift, stressRegions: ['lower_back' as const] };
    const v = run(hinge, [inj('hip', { pattern: 'hinge' })]);
    expect(v).toHaveLength(1);
    expect(v[0].detail).toMatchObject({ reason: 'pattern', injuryRegion: 'hip' });
  });
  it('padrão nulo na lesão não reprova por padrão', () => {
    const hinge = { ...EX.deadlift, stressRegions: ['lower_back' as const] };
    expect(run(hinge, [inj('hip')])).toEqual([]);
  });
  it('sem regiões: reprova com no_region se há lesão ativa; passa sem lesão', () => {
    const v = run(EX.unclassified, [inj('shoulder')]);
    expect(v).toHaveLength(1);
    expect(v[0].detail).toMatchObject({ reason: 'no_region', injuryRegion: 'shoulder' });
    expect(run(EX.unclassified, [], 'progredir')).toEqual([]);
  });
  it('lesão inativa não reprova nada, nem item sem região', () => {
    expect(run(EX.thruster, [inj('shoulder', { active: false })], 'progredir')).toEqual([]);
    expect(run(EX.unclassified, [inj('shoulder', { active: false })], 'progredir')).toEqual([]);
  });
  it('lesão other: não gera violação por item classificado', () => {
    expect(run(EX.air_squat, [inj('other')])).toEqual([]);
    expect(run(EX.thruster, [inj('other')])).toEqual([]);
  });
  it('lesão other: item sem região ainda é reprovado (passo 3)', () => {
    expect(run(EX.unclassified, [inj('other')])).toHaveLength(1);
  });
  it('shoulder e knee ativas juntas reprovam a união', () => {
    const both = [inj('shoulder'), inj('knee')];
    expect(run(EX.thruster, both)).toHaveLength(1);
    expect(run(EX.box_jump, both)).toHaveLength(1);
    expect(run(EX.push_up, both)).toHaveLength(1);
    expect(run(EX.mobility_flow, [inj('neck'), inj('shoulder')])).toEqual([]);
  });
  it('uma violação por item, mesmo com duas lesões que casam', () => {
    expect(run(EX.thruster, [inj('shoulder'), inj('knee')])).toHaveLength(1);
  });
  it('vale em qualquer bloco, inclusive warmup', () => {
    const v = run(EX.thruster, [inj('shoulder')]);
    expect(v).toHaveLength(1); // o helper usa blockKind warmup
  });
  it('a falha da auditoria: comparar só o padrão não pega a região', () => {
    // thruster tem padrão squat; lesão shoulder sem padrão só é pega pela região
    expect(run(EX.thruster, [inj('shoulder', { pattern: 'push' })])).toHaveLength(1);
  });
});
