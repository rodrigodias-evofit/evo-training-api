import { describe, expect, it } from 'vitest';
import { pdfSafeText } from './pdf-text.js';

describe('pdfSafeText (L-100)', () => {
  it('tira emoji, ideograma e controle e junta os espaços', () => {
    expect(pdfSafeText('Treino 🔥 forte')).toBe('Treino forte');
    expect(pdfSafeText('Remo 漢字 rápido\u0007')).toBe('Remo rápido');
    expect(pdfSafeText('  Wall   Ball  ')).toBe('Wall Ball');
  });
  it('mantém acento e pontuação', () => {
    expect(pdfSafeText('Recuperação: 21-15-9 · 3 kg')).toBe('Recuperação: 21-15-9 · 3 kg');
  });
});
