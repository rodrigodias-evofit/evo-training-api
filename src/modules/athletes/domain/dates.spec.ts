import { describe, expect, it } from 'vitest';
import { todayInZone } from './dates.js';

describe('todayInZone', () => {
  it('na borda da meia-noite de Brasília (UTC-3), o dia muda às 03:00 UTC', () => {
    expect(todayInZone(new Date('2027-01-05T02:59:59Z'), 'America/Sao_Paulo')).toBe('2027-01-04');
    expect(todayInZone(new Date('2027-01-05T03:00:00Z'), 'America/Sao_Paulo')).toBe('2027-01-05');
  });
  it('o mesmo instante dá dias diferentes em fusos diferentes', () => {
    const now = new Date('2027-01-05T02:00:00Z');
    expect([todayInZone(now, 'UTC'), todayInZone(now, 'America/Sao_Paulo'), todayInZone(now, 'Asia/Tokyo')]).toEqual(['2027-01-05', '2027-01-04', '2027-01-05']);
  });
  it('devolve AAAA-MM-DD com zeros', () => {
    expect(todayInZone(new Date('2027-03-02T12:00:00Z'), 'America/Sao_Paulo')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
