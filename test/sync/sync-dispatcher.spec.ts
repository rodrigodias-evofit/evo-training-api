import { describe, expect, it } from 'vitest';
import { SyncDispatcher, SyncRegistry, type SyncOpResult } from '../../src/platform/sync/index.js';
import { ACTOR, FakeDb, FakeHandler, asDb, op } from './fakes.js';

function setup(script?: (o: ReturnType<typeof op>) => SyncOpResult | Error) {
  const db = new FakeDb();
  const registry = new SyncRegistry();
  const set = new FakeHandler('set', db, script);
  registry.register(set);
  return { db, registry, set, dispatcher: new SyncDispatcher(registry, asDb(db)) };
}

describe('SyncDispatcher', () => {
  it('aplica por seq crescente mesmo com o lote fora de ordem, e responde na mesma ordem', async () => {
    const { dispatcher, set } = setup();
    const out = await dispatcher.run([op({ seq: 5 }), op({ seq: 1 }), op({ seq: 3 })], ACTOR);
    expect(set.seen.map((s) => s.seq)).toEqual([1, 3, 5]);
    expect(out.map((r) => r.seq)).toEqual([1, 3, 5]);
  });
  it('cada operação tem a própria transação, e o tratador roda dentro dela', async () => {
    const { dispatcher, set, db } = setup();
    await dispatcher.run([op({ seq: 1 }), op({ seq: 2 }), op({ seq: 3 })], ACTOR);
    expect(db.opened).toBe(3);
    expect(db.committed).toBe(3);
    expect(set.seen.every((s) => s.inTx)).toBe(true);
  });
  it('cada item leva seq, entity, id, o resultado do tratador e a ação para o aparelho', async () => {
    const a = op({ seq: 1 });
    const { dispatcher } = setup((o) => (o.seq === 1 ? { result: 'applied', serverRev: 2, clamped: true } : { result: 'stale', serverRev: 9 }));
    const out = await dispatcher.run([a, op({ seq: 2 })], ACTOR);
    expect(out[0]).toEqual({ seq: 1, entity: 'set', id: a.id, result: 'applied', serverRev: 2, clamped: true, action: 'remove' });
    expect(out[1]).toMatchObject({ result: 'stale', serverRev: 9, action: 'remove' });
  });
  it('uma operação recusada não derruba o lote: as outras são aplicadas e a recusada desfaz a própria transação', async () => {
    const { dispatcher, db } = setup((o) => (o.seq === 2 ? { result: 'rejected', code: 'ID_CONFLICT' } : { result: 'applied', serverRev: 1 }));
    const ops = Array.from({ length: 100 }, (_, i) => op({ seq: i }));
    const out = await dispatcher.run(ops, ACTOR);
    expect(out).toHaveLength(100);
    expect(out.filter((r) => r.result === 'applied')).toHaveLength(99);
    expect(out[2]).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT', action: 'retry_with_new_id' });
    expect(db.rolledBack).toBe(1);
    expect(db.committed).toBe(99);
  });
  it('cada operação trava a linha do aluno (FOR SHARE, só active) dentro da própria transação, antes do tratador', async () => {
    const { dispatcher, db } = setup();
    await dispatcher.run([op({ seq: 1 }), op({ seq: 2 })], ACTOR);
    expect(db.locks).toHaveLength(2);
    expect(db.locks.every((l) => l.inTx && /FROM users/.test(l.sql) && /status = 'active'/.test(l.sql) && /FOR SHARE/.test(l.sql))).toBe(true);
  });
  it.each(['erasing', 'erased'] as const)('usuário %s: toda operação volta rejected/PERMISSION, o tratador não roda e nada fica gravado', async (status) => {
    const { dispatcher, db, set } = setup();
    db.userStatus = status;
    const out = await dispatcher.run([op({ seq: 1 }), op({ seq: 2 }), op({ seq: 3 })], ACTOR);
    expect(out.map((r) => [r.result, r.result === 'rejected' ? r.code : null, r.action])).toEqual([
      ['rejected', 'PERMISSION', 'give_up'], ['rejected', 'PERMISSION', 'give_up'], ['rejected', 'PERMISSION', 'give_up'],
    ]);
    expect(set.seen).toHaveLength(0);
    expect(db.committed).toBe(0);
    expect(db.rolledBack).toBe(3);
  });
  it('seq repetido: o segundo recebe rejected/VALIDATION e o tratador roda uma vez só', async () => {
    const { dispatcher, set } = setup();
    const out = await dispatcher.run([op({ seq: 4 }), op({ seq: 4 })], ACTOR);
    expect(out.map((r) => r.result)).toEqual(['applied', 'rejected']);
    expect(out[1]).toMatchObject({ code: 'VALIDATION', action: 'give_up' });
    expect(set.seen).toHaveLength(1);
  });
  it('entidade sem tratador: rejected/ENTITY_UNSUPPORTED, sem transação, e o lote continua', async () => {
    const { dispatcher, db } = setup();
    const out = await dispatcher.run([op({ seq: 1, entity: 'meal' }), op({ seq: 2 })], ACTOR);
    expect(out[0]).toMatchObject({ result: 'rejected', code: 'ENTITY_UNSUPPORTED', action: 'retry_after_update' });
    expect(out[1]).toMatchObject({ result: 'applied' });
    expect(db.opened).toBe(1);
  });
  it('um tratador falso registrado para wod_result é chamado pelo despachante', async () => {
    const { dispatcher, registry, db } = setup();
    const wod = new FakeHandler('wod_result', db, () => ({ result: 'duplicate', serverRev: 3 }));
    registry.register(wod);
    const out = await dispatcher.run([op({ seq: 1, entity: 'wod_result' })], ACTOR);
    expect(wod.seen).toHaveLength(1);
    expect(out[0]).toMatchObject({ result: 'duplicate', serverRev: 3, action: 'remove' });
  });
  it('erro que o tratador não converteu sobe (vira 500), desfaz só a transação dele e deixa as anteriores gravadas', async () => {
    const { dispatcher, db } = setup((o) => (o.seq === 3 ? new Error('falha de banco') : { result: 'applied', serverRev: 1 }));
    await expect(dispatcher.run([op({ seq: 1 }), op({ seq: 2 }), op({ seq: 3 }), op({ seq: 4 })], ACTOR)).rejects.toThrow('falha de banco');
    expect(db.committed).toBe(2);
    expect(db.rolledBack).toBe(1);
    expect(db.opened).toBe(3);
  });
  it('reenvio do mesmo lote: o tratador responde duplicate e o despachante repassa sem gravar de novo', async () => {
    const seen = new Map<string, number>();
    const { dispatcher } = setup((o) => {
      if (seen.get(o.id) === o.rev) return { result: 'duplicate', serverRev: o.rev };
      seen.set(o.id, o.rev);
      return { result: 'applied', serverRev: o.rev };
    });
    const ops = [op({ seq: 1 }), op({ seq: 2 })];
    expect((await dispatcher.run(ops, ACTOR)).map((r) => r.result)).toEqual(['applied', 'applied']);
    expect((await dispatcher.run(ops, ACTOR)).map((r) => r.result)).toEqual(['duplicate', 'duplicate']);
  });
  it('o resultado devolvido pelo tratador não é alterado no objeto original', async () => {
    const frozen = Object.freeze({ result: 'applied', serverRev: 1 } as const);
    const { dispatcher } = setup(() => frozen);
    const out = await dispatcher.run([op({ seq: 1 })], ACTOR);
    expect(out[0]).toMatchObject({ result: 'applied', action: 'remove' });
    expect(frozen).toEqual({ result: 'applied', serverRev: 1 });
  });
  it('lote vazio devolve lista vazia sem abrir transação', async () => {
    const { dispatcher, db } = setup();
    expect(await dispatcher.run([], ACTOR)).toEqual([]);
    expect(db.opened).toBe(0);
  });
});
