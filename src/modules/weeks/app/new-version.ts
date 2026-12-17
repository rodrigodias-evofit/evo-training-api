import { Injectable } from '@nestjs/common';
import { METHOD_VERSION } from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { VERSION_STATES } from '../domain/states.js';
import { ApproveRepository } from '../infra/approve.repository.js';
import { TreeWriter } from './tree-writer.js';
import { VersionGuard } from './version-guard.js';

@Injectable()
export class NewVersion {
  constructor(
    private readonly db: Db,
    private readonly store: ApproveRepository,
    private readonly guard: VersionGuard,
    private readonly writer: TreeWriter,
  ) {}

  /**
   * Rota 57. A versão precisa estar publicada. Cria o rascunho seguinte com a árvore copiada (itens do treinador, sem marca de mudança).
   * A confirmação de restrições não é copiada (M9). Sem ação de auditoria própria (lista fechada).
   */
  create(actor: Actor, versionId: string) {
    return this.db.transaction(async () => {
      // Trava a linha publicada: duas chamadas ao mesmo tempo passam uma de cada vez. Todos os estados entram aqui para que o erro seja o desta rota.
      const v = await this.guard.lockForChange(actor, versionId, { states: VERSION_STATES, blockWhileGenerating: false });
      if (v.state !== 'published') throw new AppError('WEEK_NOT_PUBLISHED', 409);
      if (await this.store.openVersionExists(v.weekId)) throw new AppError('WEEK_OPEN_VERSION_EXISTS', 409);
      const versionNo = await this.store.nextVersionNo(v.weekId);
      const id = await this.store.insertCopyVersion({
        tenantId: v.tenantId, weekId: v.weekId, versionNo, intent: v.intent, phase: v.phase,
        methodVersion: METHOD_VERSION, createdBy: actor.userId,
      });
      await this.writer.copyTree(v.tenantId, v.versionId, id);
      return { weekId: v.weekId, versionId: id, versionNo, revision: 1, state: 'draft' as const };
    });
  }
}
