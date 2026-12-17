import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const script = new URL('../check-boundaries.mjs', import.meta.url).pathname;
const fixture = (n) => new URL(`./fixtures/boundaries/${n}`, import.meta.url).pathname;
const run = (n) => spawnSync(process.execPath, [script, '--root', fixture(n)], { encoding: 'utf8' });

describe('check-boundaries', () => {
  it('caso limpo passa', () => {
    const r = run('clean');
    expect(r.status, r.stderr).toBe(0);
  });
  it.each([
    ['br1', 'BR-1'],
    ['br2', 'BR-2'],
    ['br3', 'BR-3'],
    ['br4', 'BR-4'],
    ['br5', 'BR-5'],
    ['br6', 'BR-6'],
    ['br7-as-tenant', 'BR-7'],
    ['br7-global', 'BR-7'],
  ])('%s reprova citando %s', (name, rule) => {
    const r = run(name);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(rule);
  });
  it('o código real do projeto passa', () => {
    const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  });
});
