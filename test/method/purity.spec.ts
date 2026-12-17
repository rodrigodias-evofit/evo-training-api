import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', 'src', 'method');
// Montados por partes para este arquivo não casar consigo mesmo, caso a pasta de teste seja varrida um dia.
const FORBIDDEN = [
  ['Date', '.now'], ['new ', 'Date('], ['fet', 'ch('], ['@nest', 'js'], ['@pris', 'ma'], ['gener', 'ated'], ['node:', 'fs'], ['process', '.env'], ['Math', '.random'],
].map(p => p.join(''));

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.ts')) yield p;
  }
}

describe('pureza de src/method (BR-3)', () => {
  const files = [...walk(ROOT)];
  it('lê os arquivos do módulo, inclusive os testes', () => {
    expect(files.length).toBeGreaterThan(40);
    expect(files.some(f => f.endsWith('.spec.ts'))).toBe(true);
    expect(files.some(f => f.endsWith(join('rules', 'r12.ts')))).toBe(true);
  });
  it('nenhum arquivo usa relógio, rede, acaso, ambiente, Nest, Prisma, código gerado ou fs', () => {
    const hits: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const bad of FORBIDDEN) if (src.includes(bad)) hits.push(`${f}: ${bad}`);
    }
    expect(hits).toEqual([]);
  });
  it('nenhum import sai de src/method', () => {
    const hits: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/from\s+'(\.\.?\/[^']*)'/g)) {
        const depth = (m[1].match(/\.\.\//g) ?? []).length;
        const rel = f.slice(ROOT.length + 1).split('/').length - 1;   // pastas abaixo de src/method
        if (depth > rel) hits.push(`${f}: ${m[1]}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
