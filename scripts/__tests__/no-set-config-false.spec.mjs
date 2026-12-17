import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Reprova set_config(<a>, <b>, false) (terceiro argumento false), mesmo em várias linhas.
export const BAD = /set_config\s*\(([^()]|\([^()]*\))*?,\s*(?:[^(),]|\([^()]*\))+?,\s*false\s*\)/gis;

function* walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== 'generated') yield* walk(p); }
    else if (/\.ts$/.test(n) && !/\.spec\.ts$/.test(n)) yield p;
  }
}
const scan = (dir) => [...walk(dir)].filter((f) => { BAD.lastIndex = 0; return BAD.test(readFileSync(f, 'utf8')); });

describe('set_config nunca com false', () => {
  it('src/** não tem set_config com terceiro argumento false', () => {
    expect(scan(new URL('../../src', import.meta.url).pathname)).toEqual([]);
  });
  it('a varredura pega o caso ruim (prova de que o teste falha sem a proteção)', () => {
    const d = mkdtempSync(join(tmpdir(), 'cfg-'));
    writeFileSync(join(d, 'ruim.ts'), "await tx.$queryRaw`SELECT set_config('app.tenant_id', ${id}, false)`;\n");
    writeFileSync(join(d, 'ruim2.ts'), "x(`SELECT set_config(\n 'app.tenant_id',\n $1,\n FALSE)`)\n");
    writeFileSync(join(d, 'boa.ts'), "await tx.$queryRaw`SELECT set_config('app.tenant_id', ${id}, true)`;\n");
    expect(scan(d).map((f) => f.split('/').pop()).sort()).toEqual(['ruim.ts', 'ruim2.ts']);
  });
});
