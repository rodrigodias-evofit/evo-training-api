// Auditoria final (onda 2, HIGH): o procedimento de incidente usa os comandos reais do operador e traz a ordem de troca de segredos.
// Um comando errado no documento faz o plantão perder tempo na hora de conter; estes testes ligam o texto ao código.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commands } from '../../src/cli/commands.js';
import { FLAG_KEYS } from '../../src/modules/features/index.js';

const doc = readFileSync(new URL('../../docs/incidente.md', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
const schema = readFileSync(new URL('../../src/platform/config/config.schema.ts', import.meta.url), 'utf8');
const names = new Set(commands.map((c) => c.name));

describe('docs/incidente.md: comandos de contenção', () => {
  it('todo `npm run cli -- <comando>` citado existe no CLI, e o script cli existe', () => {
    expect(pkg.scripts.cli).toBeDefined();
    const cited = [...doc.matchAll(/npm run cli -- ([a-z]+:[a-z-]+)/g)].map((m) => m[1]!);
    expect(cited).toEqual(expect.arrayContaining(['flag:set', 'team:set-ai-limit', 'keys:rewrap']));
    for (const c of cited) expect(names.has(c), c).toBe(true);
  });

  it('o desligamento usa --key com uma chave válida e --off, e lista exatamente as chaves do código', () => {
    const m = doc.match(/npm run cli -- flag:set --key ([a-z_]+) --off/);
    expect(m).not.toBeNull();
    expect(FLAG_KEYS).toContain(m![1]);
    for (const k of FLAG_KEYS) expect(doc).toContain(`\`${k}\``);
    expect(doc).toMatch(/papel de banco `evo_ops`/);
    expect(commands.find((c) => c.name === 'flag:set')!.role).toBe('ops');
  });
});

describe('docs/incidente.md: troca de segredos', () => {
  const sec = doc.slice(doc.indexOf('### Troca de segredos'), doc.indexOf('## 3.'));
  const rows = sec.split('\n').filter((l) => /^\| \d+ \|/.test(l)).map((l) => l.split('|').map((c) => c.trim()));

  it('tem a tabela em ordem, de 1 a 8, começando pelo banco e terminando nas sessões', () => {
    expect(rows.map((r) => Number(r[1]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rows[0]![2]).toMatch(/Senhas de banco/);
    expect(rows[7]![2]).toMatch(/Sessões/);
    expect(sec).toMatch(/máquina limpa/);
  });

  it('cada variável citada na tabela existe na configuração da API', () => {
    const vars = [...sec.matchAll(/`([A-Z][A-Z0-9_]{3,})`/g)].map((m) => m[1]!);
    expect(vars).toEqual(expect.arrayContaining(['OPENROUTER_API_KEY', 'WEB_SHARED_SECRET', 'PDF_SHARED_SECRET', 'PHOTO_LINK_SECRET', 'PHOTO_MASTER_KEY']));
    for (const v of vars) expect(schema, v).toContain(v);
  });
});
