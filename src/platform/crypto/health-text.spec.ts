// Migração 031: texto livre de saúde cifrado na aplicação (AES-256-GCM, chave por versão derivada do anel PHOTO_MASTER_KEY).
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { KeyRing } from './envelope.js';
import { healthTextRing, openText, sealText, textKeyVersion, type HealthTextRef } from './health-text.js';

const master = (current = 1, keys: Array<[number, Buffer]> = [[1, randomBytes(32)]]): KeyRing => ({ current, keys: new Map(keys) });
const REF: HealthTextRef = { table: 'injuries', column: 'note', tenantId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c' };
const TEXT = 'Dor no joelho direito ao agachar';

describe('texto de saúde cifrado', () => {
  it('ida e volta devolve o texto; o valor não contém o texto; leva formato 1 e a versão da chave; dois selos do mesmo texto diferem', () => {
    const ring = healthTextRing(master());
    const a = sealText(TEXT, REF, ring);
    const b = sealText(TEXT, REF, ring);
    expect(openText(a, REF, ring)).toBe(TEXT);
    expect(a.includes(Buffer.from(TEXT))).toBe(false);
    expect(a.includes(Buffer.from('joelho'))).toBe(false);
    expect(a[0]).toBe(1);
    expect(textKeyVersion(a)).toBe(1);
    expect(a.length).toBe(3 + 12 + Buffer.byteLength(TEXT) + 16);
    expect(a.equals(b)).toBe(false);
    expect(openText(sealText('', REF, ring), REF, ring)).toBe('');
  });

  it('copiado para outra linha, outra equipe, outra tabela ou outra coluna, o valor não abre', () => {
    const ring = healthTextRing(master());
    const v = sealText(TEXT, REF, ring);
    for (const other of [
      { ...REF, id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d' },
      { ...REF, tenantId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5e' },
      { ...REF, table: 'pain_alerts' as const },
      { ...REF, column: 'description' },
    ]) {
      expect(() => openText(v, other, ring), JSON.stringify(other)).toThrow();
    }
  });

  it('um byte trocado (cabeçalho, nonce, texto ou etiqueta) faz a abertura falhar', () => {
    const ring = healthTextRing(master(2, [[1, randomBytes(32)], [2, randomBytes(32)]]));
    const v = sealText(TEXT, REF, ring);
    const flip = (i: number) => { const c = Buffer.from(v); c[i] = c[i]! ^ 1; return c; };
    for (const i of [2, 5, 20, v.length - 1]) expect(() => openText(flip(i), REF, ring), `byte ${i}`).toThrow();
    expect(() => openText(v.subarray(0, 30), REF, ring)).toThrow('SEALED_TEXT_INVALID');
  });

  it('a chave do texto é derivada: o anel mestre cru não abre; a versão antiga abre depois da troca; versão fora do anel não abre', () => {
    const k1 = randomBytes(32);
    const k2 = randomBytes(32);
    const ring1 = healthTextRing(master(1, [[1, k1]]));
    const old = sealText(TEXT, REF, ring1);
    expect(() => openText(old, REF, master(1, [[1, k1]]))).toThrow();
    const ring2 = healthTextRing(master(2, [[1, k1], [2, k2]]));
    expect(openText(old, REF, ring2)).toBe(TEXT);
    const fresh = sealText(TEXT, REF, ring2);
    expect(textKeyVersion(fresh)).toBe(2);
    expect(() => openText(fresh, REF, ring1)).toThrow('KEY_VERSION_UNKNOWN');
  });
});
