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
 * O trabalho de retenção usa o mesmo caminho para a conta parada (`beginForInactivity`).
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
      const deletionId = await this.begin(actor.userId, {});
      if (!deletionId) throw new AppError('CONFLICT', 409);
      return { deletionId };
    });
  }

  /**
   * Conta parada (trabalho diário de retenção): o mesmo caminho da rota 101, sem senha, com o ator `system` e `reason: 'inactive'` na auditoria.
   * Roda na transação aberta do chamador. Devolve `null` (sem gravar nada) se já há pedido aberto. Conta fora de `active` e `disabled`: CONFLICT.
   */
  async beginForInactivity(userId: string): Promise<string | null> {
    if (!this.db.hasTransaction()) throw new Error('beginForInactivity exige transação aberta');
    return this.begin(userId, { reason: 'inactive' }, { kind: 'system' });
  }

  /** Pedido `queued`, usuário `erasing` com as sessões revogadas, auditoria só com ids e o trabalho `privacy.erase`. `null`: nada a fazer. */
  private async begin(userId: string, meta: { reason?: 'inactive' }, actor?: { kind: 'system' }): Promise<string | null> {
    if (await this.repo.hasOpen(userId)) return null;
    const deletionId = await this.repo.insert(userId, this.clock.now()).catch((e: unknown) => {
      if (isUniqueViolation(e, 'deletion_requests_one_open')) throw new AppError('CONFLICT', 409);
      throw e;
    });
    if (!(await this.lifecycle.beginErase(userId))) throw new AppError('CONFLICT', 409); // desfaz o pedido junto com a transação
    await this.audit.record('account.erase', { objectType: 'deletion_request', objectId: deletionId, subjectUserId: userId, meta, actor });
    await this.boss.enqueue('privacy.erase', deletionId);
    return deletionId;
  }
}
