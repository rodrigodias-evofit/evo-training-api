import { describe, expect, it } from 'vitest';
import { trioCheck, trioFooter } from './trio.js';

describe('trio', () => {
  it('divisíveis por 3', () => {
    expect(trioCheck(15)).toEqual({ ok: true, perAthlete: 5 });
    expect(trioCheck(21)).toEqual({ ok: true, perAthlete: 7 });
    expect(trioCheck(90)).toEqual({ ok: true, perAthlete: 30 });
    expect(trioFooter(21)).toBe('÷3 por atleta: 7');
  });
  it('recusados', () => {
    for (const n of [10, 20, 0, -3, 4.5]) expect(trioCheck(n), String(n)).toEqual({ ok: false, perAthlete: null });
    expect(trioFooter(20)).toBeNull();
  });
  it('limite: 3 é o menor trio válido', () => { expect(trioCheck(3).perAthlete).toBe(1); });
});
