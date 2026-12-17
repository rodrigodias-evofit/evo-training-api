import { describe, expect, it } from 'vitest';
import { formatScheme } from './scheme-format.js';
import type { Load } from './types.js';

const none: Load = { kind: 'none', value: null };
const base = { sets: null, reps: null, durationSec: null, distanceM: null, calories: null, load: none };

describe('formatScheme', () => {
  it('séries e repetições, com carga', () => {
    expect(formatScheme({ ...base, sets: 4, reps: 8, load: { kind: 'pct_1rm', value: 80 } })).toBe('4x8 @ 80%');
    expect(formatScheme({ ...base, sets: 3, reps: 5, load: { kind: 'rpe', value: 8 } })).toBe('3x5 @ RPE 8');
    expect(formatScheme({ ...base, sets: 3, reps: 5, load: { kind: 'rpe', value: 7.5 } })).toBe('3x5 @ RPE 7,5');
    expect(formatScheme({ ...base, sets: 1, reps: 5, load: { kind: 'kg', value: 42.5 } })).toBe('1x5 @ 42,5 kg');
  });
  it('só repetições, tempo, distância e calorias', () => {
    expect(formatScheme({ ...base, reps: 8 })).toBe('8 reps');
    expect(formatScheme({ ...base, durationSec: 150 })).toBe('2:30');
    expect(formatScheme({ ...base, durationSec: 45 })).toBe('45s');
    expect(formatScheme({ ...base, distanceM: 400 })).toBe('400 m');
    expect(formatScheme({ ...base, distanceM: 1500 })).toBe('1,5 km');
    expect(formatScheme({ ...base, calories: 20 })).toBe('20 cal');
  });
  it('limites: 59 s, 60 s, 999 m, 1000 m', () => {
    expect(formatScheme({ ...base, durationSec: 59 })).toBe('59s');
    expect(formatScheme({ ...base, durationSec: 60 })).toBe('1:00');
    expect(formatScheme({ ...base, durationSec: 65 })).toBe('1:05');
    expect(formatScheme({ ...base, distanceM: 999 })).toBe('999 m');
    expect(formatScheme({ ...base, distanceM: 1000 })).toBe('1 km');
  });
  it('nada: texto vazio; carga sem volume não deixa espaço na frente', () => {
    expect(formatScheme(base)).toBe('');
    expect(formatScheme({ ...base, load: { kind: 'pct_1rm', value: 70 } })).toBe('@ 70%');
  });
  it('séries sem repetições caem para a próxima medida', () => {
    expect(formatScheme({ ...base, sets: 4, durationSec: 150 })).toBe('2:30');
  });
});
