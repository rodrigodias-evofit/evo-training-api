import { describe, expect, it } from 'vitest';
import { FORMAT_CODES, FORMATS, formatBadge, formatPill } from './formats.v1.js';

describe('formats', () => {
  it('as 10 linhas geram o badge do manual', () => {
    expect(FORMAT_CODES).toHaveLength(10);
    expect(formatBadge('amrap', { minutes: 12 })).toBe('AMRAP 12');
    expect(formatBadge('emom', { minutes: 10 })).toBe('EMOM 10');
    expect(formatBadge('for_time')).toBe('For Time');
    expect(formatBadge('ladder_21_15_9')).toBe('21-15-9 · For Time');
    expect(formatBadge('chipper')).toBe('Chipper · For Time');
    expect(formatBadge('n_rounds', { rounds: 5 })).toBe('5 Rounds · For Time');
    expect(formatBadge('death_by', { step: 2 })).toBe('EMOM ascendente');
    expect(formatBadge('intervals', { everyMin: 3, times: 5 })).toBe('A cada 3 min × 5');
    expect(formatBadge('tabata')).toBe('8 rounds · 20s/10s');
    expect(formatBadge('engine', { minutes: 20 })).toBe('Recuperação · 20 min');
  });
  it('pílulas', () => {
    expect(formatPill('ladder_21_15_9')).toBe('21·15·9');
    expect(formatPill('death_by', { step: 2 })).toBe('+2 / min');
    expect(formatPill('tabata')).toBe('20s');
    expect(formatPill('amrap', { minutes: 12 })).toBeNull();
  });
  it('só engine é condicionamento de recuperação (cond)', () => {
    expect(Object.values(FORMATS).filter(f => f.cond).map(f => f.code)).toEqual(['engine']);
  });
  it('parâmetro faltando lança FORMAT_PARAM_MISSING', () => {
    expect(() => formatBadge('amrap')).toThrow('FORMAT_PARAM_MISSING:minutes');
    expect(() => formatBadge('emom', {})).toThrow('FORMAT_PARAM_MISSING:minutes');
    expect(() => formatBadge('engine')).toThrow('FORMAT_PARAM_MISSING:minutes');
    expect(() => formatBadge('n_rounds')).toThrow('FORMAT_PARAM_MISSING:rounds');
    expect(() => formatBadge('intervals', { everyMin: 3 })).toThrow('FORMAT_PARAM_MISSING:times');
    expect(() => formatPill('death_by')).toThrow('FORMAT_PARAM_MISSING:step');
  });
  it('limites das faixas: dentro passa, fora lança FORMAT_PARAM_INVALID', () => {
    expect(formatBadge('amrap', { minutes: 1 })).toBe('AMRAP 1');
    expect(formatBadge('amrap', { minutes: 90 })).toBe('AMRAP 90');
    expect(() => formatBadge('amrap', { minutes: 0 })).toThrow('FORMAT_PARAM_INVALID:minutes');
    expect(() => formatBadge('amrap', { minutes: 91 })).toThrow('FORMAT_PARAM_INVALID:minutes');
    expect(() => formatBadge('n_rounds', { rounds: 1 })).toThrow('FORMAT_PARAM_INVALID:rounds');
    expect(() => formatBadge('n_rounds', { rounds: 21 })).toThrow('FORMAT_PARAM_INVALID:rounds');
    expect(() => formatPill('death_by', { step: 11 })).toThrow('FORMAT_PARAM_INVALID:step');
    expect(() => formatBadge('intervals', { everyMin: 16, times: 5 })).toThrow('FORMAT_PARAM_INVALID:everyMin');
    expect(() => formatBadge('intervals', { everyMin: 3, times: 1 })).toThrow('FORMAT_PARAM_INVALID:times');
    expect(() => formatBadge('amrap', { minutes: 'abc' })).toThrow('FORMAT_PARAM_INVALID:minutes');
  });
});
