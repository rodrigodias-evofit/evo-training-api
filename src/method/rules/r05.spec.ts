import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const run = (equipment: string[], exEquip: string[], substitutes: Record<string, string | null> = {}) =>
  validateWeek(week([day(1, [item({ exercise: { equipment: exEquip, substitutes } })])]), ctx({ equipment })).errors.filter(v => v.rule === 'R05');
beforeEach(resetIds);

describe('R05 EQUIPMENT_MISSING', () => {
  it('passa: aluno com o equipamento exigido', () => {
    expect(run(['barbell', 'rack'], ['barbell'])).toEqual([]);
  });
  it('passa: exercício sem equipamento nunca dispara, mesmo com aluno sem nada', () => {
    expect(run([], [])).toEqual([]);
  });
  it('falha: barra ausente, com detail.missing e substituteCode nulo', () => {
    const v = run(['dumbbell'], ['barbell']);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'EQUIPMENT_MISSING', severity: 'error', detail: { missing: 'barbell', substituteCode: null } });
  });
  it('traz o substituto cadastrado', () => {
    expect(run(['dumbbell'], ['barbell'], { barbell: 'goblet_squat' })[0].detail.substituteCode).toBe('goblet_squat');
  });
  it('substituto explicitamente nulo vira null', () => {
    expect(run([], ['barbell'], { barbell: null })[0].detail.substituteCode).toBeNull();
  });
  it('limite: com dois itens exigidos, missing é o primeiro ausente; uma violação por item', () => {
    const v = run(['barbell'], ['barbell', 'rack', 'rings']);
    expect(v).toHaveLength(1);
    expect(v[0].detail.missing).toBe('rack');
  });
});
