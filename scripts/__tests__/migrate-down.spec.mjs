// migrate-down.mjs mostra o alvo e recusa antes de conectar: sem --target-db, com nome diferente do banco da URL,
// ou com host que não é local sem EVO_DOWN_APPROVED_BY_OWNER=1. Nenhum caso aqui chega a conectar (porta 1 não responde).
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const root = new URL('../..', import.meta.url).pathname;
const script = `${root}scripts/migrate-down.mjs`;
const LOCAL = 'postgresql://ninguem:x@127.0.0.1:1/evo_test_alvo';
const REMOTE = 'postgresql://ninguem:segredo-que-nao-aparece@db.exemplo.test:5432/evo_prod';

const down = (url, args, extra = {}) => {
  const env = { ...process.env, MIGRATION_DATABASE_URL: url, ...extra };
  if (!('EVO_DOWN_APPROVED_BY_OWNER' in extra)) delete env.EVO_DOWN_APPROVED_BY_OWNER;
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env });
};

describe('migrate-down: alvo conferido antes de agir', () => {
  it('mostra host e banco e recusa sem --target-db', () => {
    const r = down(LOCAL, ['v0.0.0', '--confirm-data-loss']);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('alvo: host 127.0.0.1:1, banco evo_test_alvo');
    expect(r.stderr).toContain('falta --target-db');
  });

  it('recusa --target-db diferente do banco da URL', () => {
    const r = down(LOCAL, ['v0.0.0', '--target-db', 'evo_dev', '--confirm-data-loss']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--target-db evo_dev é diferente do banco da URL (evo_test_alvo)');
  });

  it('host que não é local exige EVO_DOWN_APPROVED_BY_OWNER=1; a senha da URL nunca aparece', () => {
    const r = down(REMOTE, ['v0.6.0', '--target-db', 'evo_prod', '--confirm-data-loss']);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('alvo: host db.exemplo.test:5432, banco evo_prod');
    expect(r.stderr).toContain('EVO_DOWN_APPROVED_BY_OWNER=1');
    expect(r.stdout + r.stderr).not.toContain('segredo-que-nao-aparece');
    const outra = down(REMOTE, ['v0.6.0', '--target-db', 'evo_prod'], { EVO_DOWN_APPROVED_BY_OWNER: 'sim' });
    expect(outra.status).toBe(1);
    expect(outra.stderr).toContain('EVO_DOWN_APPROVED_BY_OWNER=1');
  });

  it('com o nome certo num host local, passa da conferência e só então tenta conectar', () => {
    const r = down(LOCAL, ['v0.0.0', '--target-db', 'evo_test_alvo']);
    expect(r.stdout).toContain('alvo: host 127.0.0.1:1, banco evo_test_alvo');
    expect(r.stderr).not.toContain('--target-db');
    expect(r.stderr).toMatch(/ECONNREFUSED|connect/);
    expect(r.status).not.toBe(0);
  });
});
