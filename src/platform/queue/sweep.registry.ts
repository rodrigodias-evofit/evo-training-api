import { Injectable } from '@nestjs/common';

export type SweepFn = (tenantId: string) => Promise<void>;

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
