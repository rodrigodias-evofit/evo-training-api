import { Injectable } from '@nestjs/common';
import { Db, holdActiveUser } from '../db/index.js';
import type { Actor } from '../tenancy/index.js';
import type { SyncOp, SyncOpResult } from './sync-entity-handler.js';
import { actionOf, type SyncItemResult } from './sync-result.js';
import { SyncRegistry } from './sync-registry.js';

/** Sinal interno: desfaz a transação de uma operação recusada e leva o resultado para fora dela. */
class RejectedSignal extends Error {
  constructor(readonly result: Extract<SyncOpResult, { result: 'rejected' }>) {
    super('operação recusada');
  }
}

/**
 * Aplica um lote operação por operação, em ordem crescente de `seq`.
 * - Cada operação tem a própria `Db.transaction`. Se ela termina `rejected`, a transação é desfeita e nada fica gravado.
 * - Cada operação começa travando a linha do aluno (`FOR SHARE`, só com `users.status = 'active'`). O pedido de apagamento da conta espera
 *   a operação em curso terminar; a operação que chega depois dele é recusada com PERMISSION e não grava nada.
 * - O reenvio é idempotente: o tratador responde `duplicate` ou `stale` e não grava de novo.
 * - Recusa não derruba o lote. Só um erro que o tratador não converteu em resultado (falha de banco, defeito de programa) sobe e vira 500:
 *   as operações anteriores já estão gravadas, e o aparelho reenvia o lote e recebe `duplicate` nelas.
 * Devolve um item por operação recebida, na ordem de `seq`.
 */
@Injectable()
export class SyncDispatcher {
  constructor(
    private readonly registry: SyncRegistry,
    private readonly db: Db,
  ) {}

  async run(ops: readonly SyncOp[], actor: Actor): Promise<SyncItemResult[]> {
    const sorted = [...ops].sort((a, b) => a.seq - b.seq); // ordenação estável: com `seq` repetido, a primeira recebida vale
    const seen = new Set<number>();
    const out: SyncItemResult[] = [];
    for (const op of sorted) {
      const base = { seq: op.seq, entity: op.entity, id: op.id };
      const push = (r: SyncOpResult): number => out.push({ ...base, ...r, action: actionOf(r) });
      if (seen.has(op.seq)) { push({ result: 'rejected', code: 'VALIDATION' }); continue; }
      seen.add(op.seq);
      const handler = this.registry.get(op.entity);
      if (!handler) { push({ result: 'rejected', code: 'ENTITY_UNSUPPORTED' }); continue; } // o aparelho guarda e tenta de novo depois de atualizar; nunca descarta
      push(await this.applyOne(handler.apply.bind(handler), op, actor));
    }
    return out;
  }

  private async applyOne(apply: (op: SyncOp, actor: Actor) => Promise<SyncOpResult>, op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    try {
      return await this.db.transaction(async () => {
        if (!(await holdActiveUser(this.db, actor.userId))) throw new RejectedSignal({ result: 'rejected', code: 'PERMISSION' });
        const r = await apply(op, actor);
        if (r.result === 'rejected') throw new RejectedSignal(r);
        return r;
      });
    } catch (e) {
      if (e instanceof RejectedSignal) return e.result;
      throw e;
    }
  }
}
