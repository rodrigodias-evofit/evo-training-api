import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const script = new URL('../check-rls.mjs', import.meta.url).pathname;
const run = (n) => spawnSync(process.execPath, [script, '--dir', new URL(`./fixtures/rls/${n}`, import.meta.url).pathname], { encoding: 'utf8' });

describe('check-rls', () => {
  it('reprova tabela com tenant_id sem evo_enable_tenant_rls', () => {
    const r = run('bad');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('things');
  });
  it('aprova a mesma tabela com a chamada', () => expect(run('good').status).toBe(0));
  it('aprova com exceção explícita', () => expect(run('exempt').status).toBe(0));
  it('as migrações reais passam', () => {
    expect(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status).toBe(0);
  });
});
