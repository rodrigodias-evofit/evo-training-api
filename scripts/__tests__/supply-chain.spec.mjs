import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Cadeia de suprimentos: instalação sem script, atualização semanal, dono dos caminhos sensíveis,
// imagens presas por digest, teste de vida na imagem e auditoria que reprova achado alto.
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('cadeia de suprimentos', () => {
  it('o Yarn não roda script de instalação, e nenhum pacote foi liberado sem motivo', () => {
    expect(read('.yarnrc.yml')).toMatch(/^enableScripts: false$/m);
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.dependenciesMeta ?? {}).toEqual({});
  });

  it('o Dependabot olha Yarn, GitHub Actions e Docker toda semana, com poucos pedidos abertos', () => {
    const text = read('.github/dependabot.yml');
    for (const ecosystem of ['npm', 'github-actions', 'docker']) expect(text).toContain(`package-ecosystem: ${ecosystem}`);
    expect(text.match(/interval: weekly/g)).toHaveLength(3);
    for (const [, limit] of text.matchAll(/open-pull-requests-limit: (\d+)/g)) expect(Number(limit)).toBeLessThanOrEqual(3);
    expect(text.match(/open-pull-requests-limit:/g)).toHaveLength(3);
  });

  it('o CODEOWNERS dá ao dono o repositório inteiro e os caminhos de CI e de agentes', () => {
    const lines = read('.github/CODEOWNERS').split('\n').filter((l) => l && !l.startsWith('#'));
    const owner = '@rodrigodias-evofit';
    for (const path of ['*', '/.github/', '/AGENTS.md', '/CLAUDE.md', '/.claude/', '/.vscode/', '/.cursor/', '/.mcp.json', '/.devcontainer/']) {
      expect(lines, path).toContain(`${path} ${owner}`);
    }
  });

  it('toda imagem base do Dockerfile tem tag e digest', () => {
    const froms = read('Dockerfile').split('\n').filter((l) => l.startsWith('FROM '));
    expect(froms).toHaveLength(3);
    for (const line of froms) expect(line, line).toMatch(/^FROM node:24\.24\.0-slim@sha256:[0-9a-f]{64}( AS \w+)?$/);
  });

  it('a imagem tem HEALTHCHECK em /healthz pela porta 4310, sem curl', () => {
    const health = read('Dockerfile').split('\n').filter((l) => l.startsWith('HEALTHCHECK') || l.trim().startsWith('CMD ["node", "-e"'));
    expect(health.join(' ')).toMatch(/HEALTHCHECK .*--interval=/);
    expect(health.join(' ')).toContain("fetch('http://127.0.0.1:' + (process.env.PORT || 4310) + '/healthz')");
  });

  it('o banco do CI tem tag de patch e digest', () => {
    expect(read('.github/workflows/api.yml')).toMatch(/image: postgres:18\.\d+@sha256:[0-9a-f]{64}\n/);
  });

  it('a auditoria de dependências reprova achado alto no CI e no verificar --full', () => {
    for (const path of ['.github/workflows/api.yml', 'scripts/verificar']) {
      const text = read(path);
      expect(text, path).toContain('yarn npm audit --severity high');
      expect(text, path).not.toContain('--severity critical');
    }
  });
});
