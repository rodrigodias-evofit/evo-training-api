import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateTheme } from './index.js';

interface Vector {
  accent: string;
  textColor: 'white' | 'black';
  textOnAccent: number;
  accentOnBackground: number;
  ok: boolean;
}
const file = new URL('../../../contract/contrast-vectors.json', import.meta.url);
const data = JSON.parse(readFileSync(file, 'utf8')) as { background: string; vectors: Vector[] };
const near = (got: number, want: number) => Math.abs(got - want) / want <= 0.03; // tolerância relativa de 3%

describe('contraste do tema (vetores compartilhados com o PDF)', () => {
  it('são 20 vetores', () => expect(data.vectors).toHaveLength(20));
  it.each(data.vectors.map((v) => [v.accent, v] as const))('%s', (_hex, v) => {
    const r = evaluateTheme(v.accent);
    expect(r.ok).toBe(v.ok);
    expect(r.textColor).toBe(v.textColor);
    expect(near(r.textOnAccent, v.textOnAccent), `texto ${r.textOnAccent} contra ${v.textOnAccent}`).toBe(true);
    expect(near(r.accentOnBackground, v.accentOnBackground), `fundo ${r.accentOnBackground} contra ${v.accentOnBackground}`).toBe(true);
  });
  it('o arquivo é idêntico ao do repositório irmão do PDF, quando ele existe', () => {
    const sibling = new URL('../../../../evo-training-pdf/contract/contrast-vectors.json', import.meta.url);
    if (!existsSync(sibling)) return;
    expect(readFileSync(file).equals(readFileSync(sibling))).toBe(true);
  });
  it('o neutro #6B7280 passa', () => expect(evaluateTheme('#6B7280').ok).toBe(true));
});
