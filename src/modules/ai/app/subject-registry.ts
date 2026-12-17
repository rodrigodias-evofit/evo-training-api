import { Injectable } from '@nestjs/common';

type Lookup = (aiRequestId: string) => Promise<string | null>;

/**
 * Registro por método (L-27): o módulo que cria o resultado de um tipo de pedido (a HIST-ET-013 registra `week` em `onModuleInit`)
 * diz como achar o `versionId` a partir do pedido. O módulo `ai` não importa `weeks`.
 */
@Injectable()
export class AiRequestSubjectRegistry {
  private readonly lookups = new Map<'week' | 'meal', Lookup>();

  register(kind: 'week' | 'meal', lookup: Lookup): void {
    this.lookups.set(kind, lookup);
  }

  /** Sem registro para o tipo: null. */
  async subjectOf(kind: string, aiRequestId: string): Promise<string | null> {
    if (kind !== 'week' && kind !== 'meal') return null;
    const f = this.lookups.get(kind);
    return f ? f(aiRequestId) : null;
  }
}
