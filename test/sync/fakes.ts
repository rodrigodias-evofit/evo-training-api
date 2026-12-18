import type { Db } from '../../src/platform/db/index.js';
import type { SyncEntity, SyncEntityHandler, SyncOp, SyncOpResult } from '../../src/platform/sync/index.js';
import type { Actor } from '../../src/platform/tenancy/index.js';

export const ACTOR: Actor = { userId: '0192f3a0-0000-7000-8000-000000000001', sessionId: '0192f3a0-0000-7000-8000-000000000002', roles: { admin: false, coach: false, athlete: true } };

/**
 * Banco falso: registra quantas transações abriu, quais terminaram em desfazer e deixa o teste ver se uma transação estava aberta durante `apply`.
 * `client().$queryRaw` responde só à trava da linha do aluno (`holdActiveUser`): uma linha com `userStatus = 'active'`, nenhuma nos outros casos.
 */
export class FakeDb {
  opened = 0;
  committed = 0;
  rolledBack = 0;
  open = false;
  userStatus: 'active' | 'erasing' | 'erased' = 'active';
  /** Travas pedidas: se a transação estava aberta e o SQL usado. */
  readonly locks: Array<{ inTx: boolean; sql: string }> = [];
  client() {
    return {
      $queryRaw: async (strings: TemplateStringsArray): Promise<Array<{ one: number }>> => {
        this.locks.push({ inTx: this.open, sql: strings.join('?') });
        return this.userStatus === 'active' ? [{ one: 1 }] : [];
      },
    };
  }
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    this.opened += 1;
    this.open = true;
    try {
      const v = await fn();
      this.committed += 1;
      return v;
    } catch (e) {
      this.rolledBack += 1;
      throw e;
    } finally {
      this.open = false;
    }
  }
}
export const asDb = (f: FakeDb): Db => f as unknown as Db;

let n = 0;
export const op = (over: Partial<SyncOp> = {}): SyncOp => ({
  seq: n++, entity: 'set', id: `0192f3a0-0000-7000-8000-${String(1000 + n).padStart(12, '0')}`, rev: 1, deleted: false, data: {}, ...over,
});

/** Tratador falso: devolve o que `script` mandar e guarda o que viu (ordem, transação aberta). */
export class FakeHandler implements SyncEntityHandler {
  readonly seen: Array<{ seq: number; inTx: boolean }> = [];
  constructor(
    readonly entity: SyncEntity,
    private readonly db: FakeDb,
    private readonly script: (o: SyncOp) => SyncOpResult | Error = () => ({ result: 'applied', serverRev: 1 }),
  ) {}
  async apply(o: SyncOp): Promise<SyncOpResult> {
    this.seen.push({ seq: o.seq, inTx: this.db.open });
    const r = this.script(o);
    if (r instanceof Error) throw r;
    return r;
  }
}
