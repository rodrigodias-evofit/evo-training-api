import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';
import type { BlockKind } from '../types.js';

const run = (videoQuery: string | null, blockKind: BlockKind = 'strength') =>
  validateWeek(week([day(1, [item({ videoQuery, blockKind })])]), ctx()).errors.filter(v => v.rule === 'R09');
beforeEach(resetIds);

describe('R09 VIDEO_QUERY_INVALID', () => {
  it('passa: consulta válida', () => { expect(run('front squat agachamento frontal execucao')).toEqual([]); });
  it('falha: entidade e ampersand, maiúscula, sem sufixo, nulo', () => {
    for (const q of ['front squat &amp; execucao', 'front squat & execucao', 'Agachamento execucao', 'agachamento', null, '']) {
      const v = run(q);
      expect(v, String(q)).toHaveLength(1);
      expect(v[0]).toMatchObject({ code: 'VIDEO_QUERY_INVALID', severity: 'error' });
    }
  });
  it('limite: 3 caracteres antes do sufixo passam, 2 não; 80 passam, 81 não', () => {
    expect(run('abc execucao')).toEqual([]);
    expect(run('ab execucao')).toHaveLength(1);
    expect(run(`${'a'.repeat(80)} execucao`)).toEqual([]);
    expect(run(`${'a'.repeat(81)} execucao`)).toHaveLength(1);
  });
  it('cooldown sem consulta não dispara, mas cooldown com consulta inválida dispara', () => {
    expect(run(null, 'cooldown')).toEqual([]);
    expect(run('Alongar', 'cooldown')).toHaveLength(1);
  });
  it('warmup sem consulta dispara', () => { expect(run(null, 'warmup')).toHaveLength(1); });
});
