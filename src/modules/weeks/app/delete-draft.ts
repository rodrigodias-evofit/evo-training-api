import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { WeekAccess } from './week-access.js';

@Injectable()
export class DeleteDraft {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly access: WeekAccess,
  ) {}

  /**
   * Rota 58. Só `draft`. Vale também durante a geração por IA: o trabalhador, ao terminar, não acha a versão, descarta o resultado
   * e acerta o pedido sem perder o custo (L-104). A travada da linha faz o apagamento e a gravação da IA passarem um de cada vez.
   */
  delete(actor: Actor, versionId: string): Promise<void> {
    return this.db.transaction(async () => {
      const v = await this.repo.lock(versionId);
      if (!v) throw new NotFoundError();
      await this.access.forVersionOf(actor, v.athleteId, 'week.write');
      if (v.state !== 'draft') throw new AppError('WEEK_NOT_EDITABLE', 409, [{ state: v.state }]);
      if (!(await this.repo.deleteDraft(versionId))) throw new AppError('WEEK_NOT_EDITABLE', 409, [{ state: v.state }]);
      await this.repo.deleteWeekIfEmpty(v.weekId); // a árvore saiu em cascata; se era a única versão, a semana também
    });
  }
}
