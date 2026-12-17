import { describe, expect, it } from 'vitest';
import { escapeLike, freeSlug, slugify } from './slug.js';

describe('slugify', () => {
  it.each([
    ['Agachamento Búlgaro Exemplo', 'agachamento_bulgaro_exemplo'],
    ['  --Wall   Ball!! ', 'wall_ball'],
    ['Pé na barra (2x)', 'pe_na_barra_2x'],
    ['!!!', ''],
  ])('%s', (name, slug) => expect(slugify(name)).toBe(slug));
  it('trunca em 60 sem deixar _ na ponta', () => {
    const s = slugify(`${'a'.repeat(59)} b`);
    expect(s).toHaveLength(59);
    expect(slugify('x'.repeat(80))).toHaveLength(60);
  });
});

describe('freeSlug', () => {
  it('acrescenta _2, _3 até _20 e depois desiste', () => {
    expect(freeSlug('ab', new Set())).toBe('ab');
    expect(freeSlug('ab', new Set(['ab']))).toBe('ab_2');
    expect(freeSlug('ab', new Set(['ab', 'ab_2']))).toBe('ab_3');
    expect(freeSlug('ab', new Set(['ab', ...Array.from({ length: 19 }, (_, i) => `ab_${i + 2}`)]))).toBeNull();
  });
  it('base curta demais não vale e o sufixo cabe nos 60 caracteres', () => {
    expect(freeSlug('a', new Set())).toBeNull();
    const big = 'x'.repeat(60);
    expect(freeSlug(big, new Set([big]))).toBe(`${'x'.repeat(58)}_2`);
  });
});

describe('escapeLike', () => {
  it('trata %, _ e \\ como texto', () => expect(escapeLike('50%_x\\')).toBe('50\\%\\_x\\\\'));
});
