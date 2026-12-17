import { describe, expect, it } from 'vitest';
import { allowedIntents, hasActiveInjury, nextPhase, reasonForIntent, recommendedIntent } from './phases.js';
import { INTENTS, type Intent, type Phase } from './types.js';

const B: Phase = 'base'; const PR: Phase = 'progressao'; const PI: Phase = 'pico'; const D: Phase = 'deload'; const RC: Phase = 'recomeco'; const RA: Phase = 'readaptacao';
// Tabela literal da história, sem lesão. null = proibido. Colunas na ordem de INTENTS.
const NO_INJURY: [Phase | null, (Phase | null)[]][] = [
  [null, [B, B, B, B, null, null, null]],
  [RA, [B, RA, RA, RA, null, null, RA]],
  [B, [PR, B, B, B, null, null, null]],
  [PR, [PR, PR, PR, PR, PI, null, null]],
  [PI, [null, null, null, null, null, D, null]],
  [D, [RC, RC, RC, RC, null, null, null]],
  [RC, [PR, RC, RC, PR, PI, null, null]],
];
const PREVS: (Phase | null)[] = [null, RA, B, PR, PI, D, RC];

describe('nextPhase: 49 células sem lesão e 49 com lesão', () => {
  for (const [prev, row] of NO_INJURY) {
    INTENTS.forEach((intent, i) => {
      it(`${prev ?? 'nulo'} + ${intent} sem lesão = ${row[i] ?? 'proibido'}`, () => expect(nextPhase(prev, intent, false)).toBe(row[i]));
    });
  }
  for (const prev of PREVS) {
    for (const intent of INTENTS) {
      it(`${prev ?? 'nulo'} + ${intent} com lesão = ${intent === 'readaptacao' ? 'readaptacao' : 'proibido'}`, () =>
        expect(nextPhase(prev, intent, true)).toBe(intent === 'readaptacao' ? 'readaptacao' : null));
    }
  }
});

describe('allowedIntents', () => {
  it('casos da história', () => {
    expect(allowedIntents(null, false)).toEqual(['progredir', 'segurar', 'renovar', 'progredir_carga_volume']);
    expect(allowedIntents('pico', false)).toEqual(['deload']);
    expect(allowedIntents('pico', true)).toEqual(['readaptacao']);
    expect(allowedIntents('base', true)).toEqual(['readaptacao']);
  });
  it('é o conjunto das intenções que a tabela aceita, na ordem de INTENTS', () => {
    for (const [prev, row] of NO_INJURY) {
      expect(allowedIntents(prev, false)).toEqual(INTENTS.filter((_, i) => row[i] !== null));
    }
  });
  it('com lesão ativa, só readaptacao em toda fase', () => {
    for (const p of PREVS) expect(allowedIntents(p, true)).toEqual(['readaptacao']);
  });
});

describe('recommendedIntent', () => {
  it('casos da história', () => {
    expect(recommendedIntent('progressao', false, 2)).toBe('pico');
    expect(recommendedIntent('progressao', false, 1)).toBe('progredir');
    expect(recommendedIntent('progressao', false, 3)).toBe('pico');
    expect(recommendedIntent('pico', false, 0)).toBe('deload');
    expect(recommendedIntent('deload', false, 0)).toBe('progredir');
    for (const p of [null, 'readaptacao', 'base', 'deload', 'recomeco'] as const) expect(recommendedIntent(p, false, 5)).toBe('progredir');
  });
  it('lesão ativa recomenda readaptacao em qualquer fase e sequência', () => {
    for (const p of PREVS) for (const s of [0, 1, 2, 9]) expect(recommendedIntent(p, true, s)).toBe('readaptacao');
  });
  it('a recomendação sempre é uma intenção permitida', () => {
    for (const p of PREVS) for (const inj of [false, true]) for (const s of [0, 1, 2, 3]) {
      expect(allowedIntents(p, inj)).toContain(recommendedIntent(p, inj, s));
    }
  });
});

describe('reasonForIntent', () => {
  it('motivos', () => {
    expect(reasonForIntent('pico', 'pico', false)).toBe('PEAK_AFTER_PEAK');
    expect(reasonForIntent('pico', 'progredir', false)).toBe('ONLY_DELOAD_AFTER_PEAK');
    expect(reasonForIntent('pico', 'readaptacao', false)).toBe('ONLY_DELOAD_AFTER_PEAK');
    expect(reasonForIntent('base', 'deload', false)).toBe('NOT_ALLOWED_FROM_PHASE');
    expect(reasonForIntent(null, 'pico', false)).toBe('NOT_ALLOWED_FROM_PHASE');
    expect(reasonForIntent('progressao', 'pico', false)).toBe('ok');
    expect(reasonForIntent('pico', 'deload', false)).toBe('ok');
  });
  it('qualquer intenção com lesão ativa, menos readaptacao, é INJURY_ONLY_READAPT, inclusive pico depois de pico', () => {
    for (const p of PREVS) for (const i of INTENTS.filter(x => x !== 'readaptacao')) expect(reasonForIntent(p, i, true), `${p}/${i}`).toBe('INJURY_ONLY_READAPT');
    expect(reasonForIntent('pico', 'readaptacao', true)).toBe('ok');
  });
  it('ok se e somente se a fase seguinte existe', () => {
    for (const p of PREVS) for (const inj of [false, true]) for (const i of INTENTS as readonly Intent[]) {
      expect(reasonForIntent(p, i, inj) === 'ok').toBe(nextPhase(p, i, inj) !== null);
    }
  });
});

describe('hasActiveInjury', () => {
  it('só conta lesão ativa', () => {
    expect(hasActiveInjury([])).toBe(false);
    expect(hasActiveInjury([{ region: 'knee', pattern: null, active: false }])).toBe(false);
    expect(hasActiveInjury([{ region: 'knee', pattern: null, active: false }, { region: 'other', pattern: null, active: true }])).toBe(true);
  });
});
