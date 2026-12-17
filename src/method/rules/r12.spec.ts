import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const run = (changeState: 'pending' | 'confirmed' | 'reverted' | null) =>
  validateWeek(week([day(1, [item({ changeState })])]), ctx()).errors.filter(v => v.rule === 'R12');
beforeEach(resetIds);

describe('R12 CHANGE_PENDING', () => {
  it('passa: confirmed, reverted e null', () => {
    for (const s of ['confirmed', 'reverted', null] as const) expect(run(s), String(s)).toEqual([]);
  });
  it('falha: pending', () => {
    const v = run('pending');
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'CHANGE_PENDING', severity: 'error', dayIndex: 1 });
  });
  it('um item pendente entre vários dispara só para ele', () => {
    const a = item(); const b = item({ changeState: 'pending' });
    const v = validateWeek(week([day(1, [a, b])]), ctx()).errors.filter(x => x.rule === 'R12');
    expect(v.map(x => x.itemId)).toEqual([b.id]);
  });
});
