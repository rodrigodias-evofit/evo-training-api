import { describe, expect, it } from 'vitest';
import { progressionStreak } from './intent-options.js';
import { addDays, dayDate, daysBetween, weeksOverlap } from './period-rules.js';
import { todayInZone } from './today.js';

describe('regras de período', () => {
  it('semana começa no dia 1 e cada dia soma um', () => {
    expect(dayDate('2027-03-01', 1)).toBe('2027-03-01');
    expect(dayDate('2027-03-01', 7)).toBe('2027-03-07');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
  it('sobreposição: 6 dias de distância se sobrepõe e 7 não', () => {
    expect(daysBetween('2027-03-01', '2027-03-07')).toBe(6);
    expect(weeksOverlap('2027-03-01', '2027-03-07')).toBe(true);
    expect(weeksOverlap('2027-03-01', '2027-03-08')).toBe(false);
    expect(weeksOverlap('2027-03-08', '2027-03-01')).toBe(false);
  });
  it('hoje no fuso da equipe: 02h UTC ainda é o dia anterior em São Paulo', () => {
    expect(todayInZone(new Date('2027-03-02T02:00:00Z'), 'America/Sao_Paulo')).toBe('2027-03-01');
    expect(todayInZone(new Date('2027-03-02T04:00:00Z'), 'America/Sao_Paulo')).toBe('2027-03-02');
  });
});

describe('sequência de progressão', () => {
  it('conta só as semanas de progressão seguidas, da mais nova para trás', () => {
    expect(progressionStreak([])).toBe(0);
    expect(progressionStreak(['progredir', 'progredir_carga_volume', 'deload', 'progredir'])).toBe(2);
    expect(progressionStreak(['deload', 'progredir'])).toBe(0);
  });
});
