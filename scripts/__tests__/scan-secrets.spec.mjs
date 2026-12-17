import { mkdtempSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = new URL('../scan-secrets.mjs', import.meta.url).pathname;
const scan = (root) => spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });

describe('scan-secrets', () => {
  it('acha segredo e imprime só arquivo:linha', () => {
    const d = mkdtempSync(join(tmpdir(), 'sec-'));
    const fake = ['sk', 'or', 'v1', 'a'.repeat(30)].join('-'); // montado em partes: não é segredo real
    writeFileSync(join(d, 'x.ts'), `const a = 1;\nconst k = '${fake}';\n`);
    const r = scan(d);
    expect(r.status).toBe(1);
    expect(r.stderr.trim()).toBe('x.ts:2');
    expect(r.stderr).not.toContain('aaaa');
  });
  it('atribuição literal reprova; variável e substituição de comando passam', () => {
    const d = mkdtempSync(join(tmpdir(), 'sec-'));
    writeFileSync(join(d, 'ok.sh'), 'PASSWORD=$(openssl rand -hex 16)\nexport API_KEY="$OUTRA_VARIAVEL"\n');
    expect(scan(d).status).toBe(0);
    writeFileSync(join(d, 'ruim.sh'), 'DB_PASSWORD=umvalorliteral123\n');
    const r = scan(d);
    expect(r.status).toBe(1);
    expect(r.stderr.trim()).toBe('ruim.sh:1');
  });
  it('árvore limpa passa', () => {
    const d = mkdtempSync(join(tmpdir(), 'sec-'));
    writeFileSync(join(d, 'x.ts'), 'export const a = 1;\n');
    expect(scan(d).status).toBe(0);
  });
});
