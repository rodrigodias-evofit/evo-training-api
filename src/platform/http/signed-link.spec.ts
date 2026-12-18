// HIST-ET-023, critério 4: o link assinado. Assinatura errada é sempre `invalid` (404); `expired` só depois de a assinatura conferir (410).
import { describe, expect, it } from 'vitest';
import { signLink, verifyLink } from './signed-link.js';

const SECRET = 's'.repeat(32);
const PARTS = ['photo', '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c', '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d'];

describe('link assinado', () => {
  const exp = 2_000_000_300;
  const sig = signLink(SECRET, PARTS, exp);
  it('assinatura certa dentro do prazo: ok; no segundo exato da expiração ainda vale', () => {
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyLink(SECRET, PARTS, exp, sig, exp - 300)).toBe('ok');
    expect(verifyLink(SECRET, PARTS, exp, sig, exp)).toBe('ok');
  });
  it('depois do prazo, com assinatura certa: expired', () => {
    expect(verifyLink(SECRET, PARTS, exp, sig, exp + 1)).toBe('expired');
  });
  it('qualquer parte trocada: invalid, mesmo depois do prazo (vencido não revela que o link existiu)', () => {
    const now = exp + 1000;
    expect(verifyLink(SECRET, PARTS, exp + 1, sig, now)).toBe('invalid');
    expect(verifyLink(SECRET, PARTS.map((p, i) => (i === 1 ? p.replace(/5b$/, '5c') : p)), exp, sig, now)).toBe('invalid');
    expect(verifyLink(SECRET, [...PARTS.slice(0, 3), PARTS[2]!], exp, sig, now)).toBe('invalid');
    expect(verifyLink('o'.repeat(32), PARTS, exp, sig, now)).toBe('invalid');
    const flipped = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
    expect(verifyLink(SECRET, PARTS, exp, flipped, now)).toBe('invalid');
  });
  it('assinatura fora do formato (curta, maiúscula, vazia) ou exp não inteiro: invalid, sem lançar', () => {
    expect(verifyLink(SECRET, PARTS, exp, sig.slice(0, 62), exp)).toBe('invalid');
    expect(verifyLink(SECRET, PARTS, exp, sig.toUpperCase(), exp)).toBe('invalid');
    expect(verifyLink(SECRET, PARTS, exp, '', exp)).toBe('invalid');
    expect(verifyLink(SECRET, PARTS, Number.NaN, sig, exp)).toBe('invalid');
  });
});
