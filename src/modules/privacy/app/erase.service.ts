import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { Db, isUniqueViolation } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { ACCOUNT_LIFECYCLE, type AccountLifecycle } from '../../../platform/ports/index.js';
import { BossService } from '../../../platform/queue/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AuditService } from '../../audit/index.js';
import { DeletionRepository } from '../infra/deletion.repository.js';
import { PasswordThrottle } from './password-throttle.js';

/**
 * Rota 101 (HIST-ET-027): pedido de apagamento da conta. A senha é conferida antes, fora de transação.
 * Uma transação: pedido `queued`, usuário `erasing` com todas as sessões revogadas (L-42), auditoria só com ids e o trabalho `privacy.erase`.
 * Se qualquer passo falha, nada fica (o trabalho entra junto com a linha ou não entra).
 */
@Injectable()
export class EraseService {
  constructor(
    private readonly db: Db,
    private readonly repo: DeletionRepository,
    private readonly audit: AuditService,
    private readonly boss: BossService,
    private readonly clock: Clock,
    private readonly throttle: PasswordThrottle,
    @Inject(ACCOUNT_LIFECYCLE) private readonly lifecycle: AccountLifecycle,
  ) {}

  async request(actor: Actor, password: string): Promise<{ deletionId: string }> {
    if (!actor.roles.athlete) throw new AppError('FORBIDDEN', 403);
    await this.throttle.check(actor.userId, password);
    return this.db.transaction(async () => {
      if (await this.repo.hasOpen(actor.userId)) throw new AppError('CONFLICT', 409);
      const deletionId = await this.repo.insert(actor.userId, this.clock.now()).catch((e: unknown) => {
        if (isUniqueViolation(e, 'deletion_requests_one_open')) throw new AppError('CONFLICT', 409);
        throw e;
      });
      if (!(await this.lifecycle.beginErase(actor.userId))) throw new AppError('CONFLICT', 409);
      await this.audit.record('account.erase', { objectType: 'deletion_request', objectId: deletionId, subjectUserId: actor.userId });
      await this.boss.enqueue('privacy.erase', deletionId);
      return { deletionId };
    });
  }
}
