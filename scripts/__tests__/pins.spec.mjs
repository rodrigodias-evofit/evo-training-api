import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };

describe('versões fixas', () => {
  it('nenhuma dependência usa ^, ~, latest ou faixa', () => {
    for (const [name, v] of Object.entries(deps)) {
      expect(v, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
  it('Yarn 4.19.0 e Node 24.24.0', () => {
    expect(pkg.packageManager).toBe('yarn@4.19.0');
    expect(pkg.engines.node).toBe('24.24.0');
  });
  it('o prisma é o 7.10.1, nunca a série 8', () => {
    expect(deps.prisma).toBe('7.10.1');
    expect(deps['@prisma/client']).toBe('7.10.1');
  });
  it('o ambiente é Node v24.24.0', () => {
    expect(process.version).toBe('v24.24.0');
  });
  it('contract/VERSION é igual à versão do package.json', () => {
    expect(readFileSync(new URL('../../contract/VERSION', import.meta.url), 'utf8').trim()).toBe(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version);
  });
});
