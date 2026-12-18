import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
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

// Auditoria final: o modo --history varre `git log -p --all` e sai só com tipo, commit e arquivo, nunca o valor.
describe('scan-secrets --history', () => {
  const git = (d, ...a) => execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'commit.gpgsign=false', ...a], { cwd: d, encoding: 'utf8' });
  const history = (cwd) => spawnSync(process.execPath, [script, '--history'], { cwd, encoding: 'utf8' });

  it('acha o segredo que entrou e saiu do histórico; a árvore atual passa', () => {
    const d = mkdtempSync(join(tmpdir(), 'sec-hist-'));
    try {
      git(d, 'init', '-q');
      const fake = ['gh', 'p_', 'c'.repeat(36)].join(''); // montado em partes: não é segredo real
      writeFileSync(join(d, 'deploy.ts'), `const t = '${fake}';\n`);
      git(d, 'add', '.');
      git(d, 'commit', '-q', '-m', 'um');
      const sha = git(d, 'rev-parse', 'HEAD').trim().slice(0, 12);
      writeFileSync(join(d, 'deploy.ts'), 'const t = process.env.T;\n');
      git(d, 'commit', '-q', '-am', 'dois');
      expect(scan(d).status).toBe(0);
      const r = history(d);
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe(`github_token ${sha} deploy.ts`);
      expect(r.stdout + r.stderr).not.toContain('cccc');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('histórico limpo passa; pasta sem git sai com 2', () => {
    const d = mkdtempSync(join(tmpdir(), 'sec-hist-'));
    try {
      git(d, 'init', '-q');
      writeFileSync(join(d, 'a.ts'), 'export const a = 1;\n');
      git(d, 'add', '.');
      git(d, 'commit', '-q', '-m', 'um');
      const ok = history(d);
      expect([ok.status, ok.stdout.trim()]).toEqual([0, 'scan-secrets --history: ok']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
    const semGit = mkdtempSync(join(tmpdir(), 'sec-nogit-'));
    try {
      expect(history(semGit).status).toBe(2);
    } finally {
      rmSync(semGit, { recursive: true, force: true });
    }
  });

  it('--self-test passa', () => {
    const r = spawnSync(process.execPath, [script, '--self-test'], { encoding: 'utf8' });
    expect([r.status, r.stdout.trim()]).toEqual([0, 'scan-secrets --self-test: ok']);
  });
});
