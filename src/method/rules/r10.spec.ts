import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const t = (visible: boolean) => week([day(1, [item({ exercise: { visible } })])]);
beforeEach(resetIds);

describe('R10 EXERCISE_NOT_ALLOWED', () => {
  it('passa: exercício visível', () => {
    expect(validateWeek(t(true), ctx()).errors.filter(v => v.rule === 'R10')).toEqual([]);
  });
  it('falha: exercício escondido', () => {
    const v = validateWeek(t(false), ctx()).errors.filter(x => x.rule === 'R10');
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'EXERCISE_NOT_ALLOWED', severity: 'error', dayIndex: 1 });
  });
  it('allowArchived true libera a revalidação; false ou ausente não', () => {
    expect(validateWeek(t(false), ctx(), { allowArchived: true }).errors.filter(v => v.rule === 'R10')).toEqual([]);
    expect(validateWeek(t(false), ctx(), { allowArchived: false }).errors.filter(v => v.rule === 'R10')).toHaveLength(1);
    expect(validateWeek(t(false), ctx(), {}).errors.filter(v => v.rule === 'R10')).toHaveLength(1);
  });
  it('allowArchived não libera nenhuma outra regra', () => {
    const w = week([day(1, [item({ exercise: { visible: false, equipment: ['barbell'] }, changeState: 'pending' })])]);
    const r = validateWeek(w, ctx({ equipment: [] }), { allowArchived: true });
    expect(r.errors.map(v => v.rule)).toEqual(['R05', 'R12']);
  });
});
