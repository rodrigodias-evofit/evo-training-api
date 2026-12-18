// HIST-ET-028, critério 10b: reaplicar apagamentos depois de restaurar um backup (L-50, L-66).
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { LEDGER_KEYS, parseLedger } from '../reapply-erasures.mjs';

const root = new URL('../..', import.meta.url).pathname;
const script = `${root}scripts/reapply-erasures.mjs`;
const run = (args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, REAPPLY_DATABASE_URL: 'postgresql://ninguem@127.0.0.1:1/evo_test_nada' } });
const item = { id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', tenant_id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c', user_id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d', completed_at: '2027-01-10T12:00:00.000Z' };

describe('reapply-erasures: argumentos', () => {
  it('exige um modo só', () => {
    for (const args of [[], ['--export-ledger', 'a.json', '--ledger', 'b.json']]) {
      const r = run(args);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('uso: reapply-erasures.mjs');
    }
  });
  it('--export-ledger só lê: recusa --confirm', () => {
    const r = run(['--export-ledger', 'a.json', '--confirm']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('não aceita --confirm');
  });
});

describe('reapply-erasures: o livro guarda só ids e datas', () => {
  it('as chaves do livro são id, tenant_id, user_id e completed_at', () => {
    expect(LEDGER_KEYS).toEqual(['id', 'tenant_id', 'user_id', 'completed_at']);
  });
  it('aceita o livro certo', () => {
    expect(parseLedger(JSON.stringify([item]))).toEqual([item]);
    expect(parseLedger('[]')).toEqual([]);
  });
  it('recusa livro com campo a mais (nome, e-mail, cleanup) ou faltando', () => {
    for (const bad of [{ ...item, name: 'Aluno Exemplo' }, { ...item, email: 'aluno@exemplo.test' }, { ...item, cleanup: {} }, { id: item.id, tenant_id: item.tenant_id, user_id: item.user_id }]) {
      expect(() => parseLedger(JSON.stringify([bad]))).toThrow(/livro inválido/);
    }
  });
  it('recusa id que não é UUID, data inválida e arquivo que não é lista', () => {
    expect(() => parseLedger(JSON.stringify([{ ...item, user_id: 'x' }]))).toThrow(/UUID/);
    expect(() => parseLedger(JSON.stringify([{ ...item, completed_at: 'ontem' }]))).toThrow(/data/);
    expect(() => parseLedger(JSON.stringify({ items: [item] }))).toThrow(/lista/);
  });
});

// Os passos abaixo precisam da tabela `deletion_requests` e do trabalho `privacy.erase` da HIST-ET-027 (etapa B da HIST-ET-028).
describe('reapply-erasures: backup restaurado traz de volta o aluno apagado (banco de teste)', () => {
  it.todo('(1) tira um instantâneo do banco antes do pedido de apagamento');
  it.todo('(2) cria o pedido e roda o apagamento até done');
  it.todo('(3) --export-ledger grava só ids e datas dos pedidos done');
  it.todo('(4) restaura o instantâneo: o aluno volta e a linha de deletion_requests some');
  it.todo('(5) --ledger sem --confirm lista 1 e não muda nada');
  it.todo('(6) --ledger --confirm reenfileira 1; depois do trabalho o aluno está apagado de novo');
  it.todo('(7) rodar de novo lista 0 reaplicados');
  it.todo('(8) o arquivo do livro não contém nome, e-mail nem texto livre');
});
