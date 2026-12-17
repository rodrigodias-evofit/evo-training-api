import { describe, expect, it } from 'vitest';
import { pgCodeOf, tryWrite } from '../../src/platform/sync/index.js';

/** Cliente falso: guarda cada comando `$executeRaw` na ordem em que chegou. */
function fakeTx() {
  const log: string[] = [];
  const tx = { $executeRaw: (s: TemplateStringsArray) => { log.push(s.join('?')); return Promise.resolve(0); } };
  return { tx: tx as unknown as Parameters<typeof tryWrite>[0], log };
}

describe('tryWrite', () => {
  it('sucesso: abre o ponto de salvamento, roda e o libera', async () => {
    const { tx, log } = fakeTx();
    expect(await tryWrite(tx, async () => 7)).toEqual({ ok: true, value: 7 });
    expect(log).toEqual(['SAVEPOINT evo_op', 'RELEASE SAVEPOINT evo_op']);
  });
  it.each([
    ['23505 direto no erro', { code: '23505' }, '23505'],
    ['42501 direto no erro', { code: '42501' }, '42501'],
    ['23505 em meta.code (P2010 do Prisma)', { code: 'P2010', meta: { code: '23505' } }, '23505'],
    ['23505 na causa do adaptador', { code: 'P2010', meta: { driverAdapterError: { cause: { originalCode: '23505' } } } }, '23505'],
    ['23505 em cause.originalCode', { cause: { originalCode: '23505' } }, '23505'],
    ['P2002 do Prisma (unicidade)', { code: 'P2002' }, '23505'],
    ['42501 só no texto', new Error('new row violates row-level security policy (42501)'), '42501'],
  ])('conflito de id vira { ok: false } depois de voltar ao ponto de salvamento: %s', async (_n, err, pgCode) => {
    const { tx, log } = fakeTx();
    const r = await tryWrite(tx, async () => { throw err; });
    expect(r).toEqual({ ok: false, pgCode });
    expect(log).toEqual(['SAVEPOINT evo_op', 'ROLLBACK TO SAVEPOINT evo_op']);
  });
  it('outro erro sobe, mas só depois de voltar ao ponto de salvamento (a transação não fica abortada)', async () => {
    const { tx, log } = fakeTx();
    await expect(tryWrite(tx, async () => { throw new Error('conexão caiu'); })).rejects.toThrow('conexão caiu');
    expect(log).toEqual(['SAVEPOINT evo_op', 'ROLLBACK TO SAVEPOINT evo_op']);
  });
  it('42501 por falta de permissão na tabela é defeito nosso, não conflito de id: sobe, para o aparelho não trocar o id sem fim', async () => {
    const { tx, log } = fakeTx();
    const err = Object.assign(new Error('permission denied for table workout_sessions'), { code: '42501' });
    await expect(tryWrite(tx, async () => { throw err; })).rejects.toBe(err);
    expect(log).toEqual(['SAVEPOINT evo_op', 'ROLLBACK TO SAVEPOINT evo_op']);
  });
  it('erro de checagem do banco (23514) não é conflito de id: sobe', async () => {
    const { tx } = fakeTx();
    await expect(tryWrite(tx, async () => { throw { code: '23514' }; })).rejects.toEqual({ code: '23514' });
  });
});

describe('pgCodeOf', () => {
  it('devolve null para erro sem código reconhecido', () => {
    expect(pgCodeOf(new Error('algo'))).toBeNull();
    expect(pgCodeOf(null)).toBeNull();
    expect(pgCodeOf({ code: 'P2025' })).toBeNull();
  });
  it('não confunde número parecido dentro de outro número', () => {
    expect(pgCodeOf(new Error('linha 1423505 não achada'))).toBeNull();
  });
});
