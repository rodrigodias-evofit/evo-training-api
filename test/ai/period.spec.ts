import { describe, expect, it } from 'vitest';
import { periodOf } from '../../src/modules/ai/domain/period.js';

describe('periodOf', () => {
  it('2027-02-01T01:00Z é janeiro em Brasília e fevereiro em UTC', () => {
    const d = new Date('2027-02-01T01:00:00Z');
    expect(periodOf(d, 'America/Sao_Paulo')).toBe('2027-01');
    expect(periodOf(d, 'UTC')).toBe('2027-02');
  });
  it('virada de ano e mês de um dígito', () => {
    expect(periodOf(new Date('2027-01-01T02:00:00Z'), 'America/Sao_Paulo')).toBe('2026-12');
    expect(periodOf(new Date('2027-03-15T12:00:00Z'), 'America/Sao_Paulo')).toBe('2027-03');
  });
  it('fuso inválido falha em vez de gravar período errado', () => {
    expect(() => periodOf(new Date(), 'Nao/Existe')).toThrow();
  });
});
