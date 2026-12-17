import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';
import type { BlockKind, Intent, Load, WeekItem } from '../types.js';

const mk = (load: Load, over: Partial<WeekItem> = {}) => week([day(1, [item({ load, ...over })])]);
const run = (intent: Intent, prev: Load | null, cur: Load, over: Partial<WeekItem> = {}, prevOver: Partial<WeekItem> = {}) =>
  validateWeek(mk(cur, over), ctx({ intent, previousTree: prev ? mk(prev, prevOver) : null })).warnings.filter(v => v.rule === 'W01');
const pct = (value: number): Load => ({ kind: 'pct_1rm', value });
const rpe = (value: number): Load => ({ kind: 'rpe', value });
beforeEach(resetIds);

describe('W01 LOAD_OUT_OF_RANGE', () => {
  it('progredir pct: 80 para 82,4 (+3%) não avisa; 80 para 85 (+6,25%) avisa', () => {
    expect(run('progredir', pct(80), pct(82.4))).toEqual([]);
    const v = run('progredir', pct(80), pct(85));
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'LOAD_OUT_OF_RANGE', severity: 'warning', dayIndex: 1 });
  });
  it('progredir pct: limites +2,00% e +4,00% não avisam; 81,5 (+1,88%) e 83,3 (+4,13%) avisam', () => {
    expect(run('progredir', pct(80), pct(81.6))).toEqual([]);
    expect(run('progredir', pct(80), pct(83.2))).toEqual([]);
    expect(run('progredir', pct(80), pct(81.5))).toHaveLength(1);
    expect(run('progredir', pct(80), pct(83.3))).toHaveLength(1);
  });
  it('progredir pct: sem variação e queda avisam', () => {
    expect(run('progredir', pct(80), pct(80))).toHaveLength(1);
    expect(run('progredir', pct(80), pct(78))).toHaveLength(1);
  });
  it('progredir rpe: 7 para 7,5 e 8 não avisam; 7 para 8,5 avisa; 7 para 7 avisa', () => {
    expect(run('progredir', rpe(7), rpe(7.5))).toEqual([]);
    expect(run('progredir', rpe(7), rpe(8))).toEqual([]);
    expect(run('progredir', rpe(7), rpe(8.5))).toHaveLength(1);
    expect(run('progredir', rpe(7), rpe(7))).toHaveLength(1);
  });
  it('progredir sem item anterior correspondente não avisa; só vale no bloco strength', () => {
    expect(run('progredir', null, pct(85))).toEqual([]);
    expect(run('progredir', pct(80), pct(95), { blockKind: 'metcon' as BlockKind }, { blockKind: 'metcon' as BlockKind })).toEqual([]);
  });
  it('progredir com troca do tipo de carga avisa', () => {
    expect(run('progredir', pct(80), rpe(8))).toHaveLength(1);
  });
  it('pico: 86 e 92 não avisam; 85 e 93 avisam', () => {
    expect(run('pico', null, pct(86))).toEqual([]);
    expect(run('pico', null, pct(92))).toEqual([]);
    expect(run('pico', null, pct(85))).toHaveLength(1);
    expect(run('pico', null, pct(93))).toHaveLength(1);
  });
  it('pico: 85,999 arredonda para 86 e passa; 85,994 avisa (round2)', () => {
    expect(run('pico', null, pct(85.999))).toEqual([]);
    expect(run('pico', null, pct(85.994))).toHaveLength(1);
  });
  it('deload: 65 e 70 não avisam; 64 e 71 avisam; 72 avisa', () => {
    expect(run('deload', null, pct(65))).toEqual([]);
    expect(run('deload', null, pct(70))).toEqual([]);
    expect(run('deload', null, pct(64))).toHaveLength(1);
    expect(run('deload', null, pct(71))).toHaveLength(1);
    expect(run('deload', null, pct(72))).toHaveLength(1);
  });
  it('segurar e renovar: carga igual não avisa, diferente avisa', () => {
    for (const i of ['segurar', 'renovar'] as const) {
      expect(run(i, pct(80), pct(80))).toEqual([]);
      expect(run(i, pct(80), pct(81))).toHaveLength(1);
    }
  });
  it('progredir_carga_volume: 80 para 82 (+2,5%) com sets 4 para 5 não avisa', () => {
    expect(run('progredir_carga_volume', pct(80), pct(82), { sets: 5 }, { sets: 4 })).toEqual([]);
  });
  it('progredir_carga_volume: +1 rep também vale', () => {
    expect(run('progredir_carga_volume', pct(80), pct(82), { reps: 9 }, { reps: 8 })).toEqual([]);
  });
  it('progredir_carga_volume: carga +2,5% com sets e reps iguais avisa', () => {
    expect(run('progredir_carga_volume', pct(80), pct(82))).toHaveLength(1);
  });
  it('progredir_carga_volume: 80 para 85 com +1 série avisa (carga fora da faixa)', () => {
    expect(run('progredir_carga_volume', pct(80), pct(85), { sets: 5 }, { sets: 4 })).toHaveLength(1);
  });
  it('progredir_carga_volume: +2 séries não é "exatamente 1" e avisa', () => {
    expect(run('progredir_carga_volume', pct(80), pct(82), { sets: 6 }, { sets: 4 })).toHaveLength(1);
  });
  it('progredir_carga_volume: limites +2% e +3% não avisam; 1,99 e 3,01 avisam', () => {
    expect(run('progredir_carga_volume', pct(100), pct(102), { sets: 5 }, { sets: 4 })).toEqual([]);
    expect(run('progredir_carga_volume', pct(100), pct(103), { sets: 5 }, { sets: 4 })).toEqual([]);
    expect(run('progredir_carga_volume', pct(100), pct(101.99), { sets: 5 }, { sets: 4 })).toHaveLength(1);
    expect(run('progredir_carga_volume', pct(100), pct(103.01), { sets: 5 }, { sets: 4 })).toHaveLength(1);
  });
  it('readaptacao nunca avisa por W01', () => {
    expect(run('readaptacao', pct(80), pct(99))).toEqual([]);
  });
  it('casa itens repetidos pela ordem de aparição', () => {
    const prev = week([day(1, [item({ load: pct(80) }), item({ load: pct(70) })])]);
    const cur = week([day(1, [item({ load: pct(82.4) }), item({ load: pct(72.1) })])]);
    expect(validateWeek(cur, ctx({ intent: 'progredir', previousTree: prev })).warnings.filter(v => v.rule === 'W01')).toEqual([]);
  });
});
