import { Injectable } from '@nestjs/common';

export type SweepFn = (tenantId: string) => Promise<void>;
export type GlobalSweepFn = () => Promise<void>;

/**
 * Funções da varredura (L-72). Cada uma recebe a equipe já aberta no contexto e não chama `asTenant` nem a função de porta.
 * Quem percorre as equipes é só o corredor (`SweepRunner`). Nome repetido lança erro.
 */
@Injectable()
export class SweepRegistry {
  private readonly fns = new Map<string, SweepFn>();

  register(name: string, fn: SweepFn): void {
    if (this.fns.has(name)) throw new Error(`varredura já registrada: ${name}`);
    this.fns.set(name, fn);
  }

  entries(): Array<[string, SweepFn]> {
    return [...this.fns.entries()];
  }
}

/**
 * Funções do trabalho diário de retenção (`ops.retention`). Rodam em toda equipe, ativa ou desativada (`suspended`).
 * `registerGlobal` aceita função sem equipe (por exemplo, a auditoria do operador, com `tenant_id` nulo); ela roda uma vez, depois das equipes.
 */
@Injectable()
export class RetentionRegistry extends SweepRegistry {
  private readonly globalFns = new Map<string, GlobalSweepFn>();

  registerGlobal(name: string, fn: GlobalSweepFn): void {
    if (this.globalFns.has(name)) throw new Error(`varredura já registrada: ${name}`);
    this.globalFns.set(name, fn);
  }

  globals(): Array<[string, GlobalSweepFn]> {
    return [...this.globalFns.entries()];
  }
}
