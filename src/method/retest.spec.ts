import { describe, expect, it } from 'vitest';
import { isRetestDue } from './retest.js';

describe('isRetestDue', () => {
  it('90 dias não vence; 91 vence', () => {
    expect(isRetestDue('2027-01-01', '2027-04-01')).toBe(false);
    expect(isRetestDue('2027-01-01', '2027-04-02')).toBe(true);
  });
  it('mesmo dia e data de hoje anterior à marca', () => {
    expect(isRetestDue('2027-01-01', '2027-01-01')).toBe(false);
    expect(isRetestDue('2027-06-01', '2027-01-01')).toBe(false);
  });
  it('virada de ano', () => {
    expect(isRetestDue('2026-12-31', '2027-03-31')).toBe(false);
    expect(isRetestDue('2026-12-31', '2027-04-01')).toBe(true);
  });
  it('ano bissexto', () => {
    expect(isRetestDue('2028-01-01', '2028-03-31')).toBe(false);
    expect(isRetestDue('2028-01-01', '2028-04-01')).toBe(true);
  });
  it('a partir de 29 de fevereiro de ano bissexto', () => {
    expect(isRetestDue('2028-02-29', '2028-05-29')).toBe(false);   // 90 dias
    expect(isRetestDue('2028-02-29', '2028-05-30')).toBe(true);    // 91 dias
  });
});
