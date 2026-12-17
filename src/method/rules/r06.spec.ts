import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';
import type { BlockKind } from '../types.js';

const days = (list: number[], blockKind: BlockKind = 'strength', code = 'squat_back') =>
  week(list.map(d => day(d, [item({ blockKind, exercise: { code } })])));
const run = (t: ReturnType<typeof week>) => validateWeek(t, ctx({ marks: { squat_back: 100 } })).errors.filter(v => v.rule === 'R06');
beforeEach(resetIds);

describe('R06 MOVEMENT_REPEAT', () => {
  it('passa: dias 1 e 4', () => { expect(run(days([1, 4]))).toEqual([]); });
  it('limite: o mesmo exercício em 2 dias seguidos (1 e 2) passa', () => { expect(run(days([1, 2]))).toEqual([]); });
  it('passa: dois itens do mesmo exercício só no dia 1 contam 1 dia', () => {
    const t = week([day(1, [item(), item(), item()])]);
    expect(run(t)).toEqual([]);
  });
  it('falha: dias 1, 2 e 3 (three_consecutive)', () => {
    const v = run(days([1, 2, 3]));
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'MOVEMENT_REPEAT', severity: 'error', detail: { reason: 'three_consecutive' } });
  });
  it('falha: dias 2, 3 e 4 (three_consecutive)', () => { expect(run(days([2, 3, 4]))[0].detail.reason).toBe('three_consecutive'); });
  it('falha: dias 1, 3 e 5 (over_two)', () => {
    const v = run(days([1, 3, 5]));
    expect(v).toHaveLength(1);
    expect(v[0].detail.reason).toBe('over_two');
  });
  it('limite: dias 7 e 1 não são seguidos; 6, 7 e 1 não é three_consecutive', () => {
    expect(run(days([7, 1]))).toEqual([]);
    expect(run(days([6, 7, 1]))[0].detail.reason).toBe('over_two');
  });
  it('limite: 4 dias com 3 seguidos dá three_consecutive (prioridade)', () => {
    expect(run(days([1, 2, 3, 6]))[0].detail.reason).toBe('three_consecutive');
  });
  it('conta dias, não itens: 3 itens em 2 dias passam; 3 itens em 3 dias disparam', () => {
    expect(run(week([day(1, [item(), item()]), day(3, [item()])]))).toEqual([]);
    expect(run(days([1, 3, 5]))).toHaveLength(1);
  });
  it('aquecimento não conta', () => { expect(run(days([1, 2, 3], 'warmup'))).toEqual([]); });
  it('aquecimento em 2 dias mais bloco principal em 2 dias não soma', () => {
    const t = week([day(1, [item({ blockKind: 'warmup' })]), day(2, [item({ blockKind: 'warmup' })]), day(3, [item()]), day(5, [item()])]);
    expect(run(t)).toEqual([]);
  });
  it('exercícios diferentes não se somam', () => {
    const t = week([day(1, [item({ exercise: { code: 'a' } })]), day(2, [item({ exercise: { code: 'b' } })]), day(3, [item({ exercise: { code: 'c' } })])]);
    expect(run(t)).toEqual([]);
  });
});
