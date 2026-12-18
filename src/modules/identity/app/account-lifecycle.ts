import { Global, Injectable, Module } from '@nestjs/common';
import { Db, isUniqueViolation, raisedText } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { ACCOUNT_LIFECYCLE, PASSWORD_VERIFIER, type AccountLifecycle } from '../../../platform/ports/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AuditModule } from '../../audit/index.js';
import { SessionRepository } from '../infra/session.repository.js';
import { TermsRepository } from '../infra/terms.repository.js';
import { UserRepository } from '../infra/user.repository.js';
import { MeService } from './me.service.js';
import { DbPasswordVerifier } from './password-verifier.js';
import { PasswordService } from './password.service.js';
import { TermsService } from './terms.service.js';

/** Nome do usuário apagado (L-8). O histórico de acesso mostra este nome quando o ator foi apagado. */
export const ERASED_NAME = 'Usuário apagado';

/**
 * Porta ACCOUNT_LIFECYCLE (HIST-ET-027). As escritas rodam na transação do chamador (Db.client()).
 * `beginErase` (L-42) e `markErased` são os únicos lugares que levam o usuário a `erasing` e `erased`.
 */
@Injectable()
export class DbAccountLifecycle implements AccountLifecycle {
  constructor(
    private readonly db: Db,
    private readonly sessions: SessionRepository,
    private readonly me: MeService,
  ) {}

  async changeEmail(userId: string, newEmail: string, keepSessionId: string): Promise<void> {
    try {
      await this.db.client().$executeRaw`UPDATE users SET email = ${newEmail.toLowerCase()} WHERE id = ${userId}::uuid AND status = 'active'`;
    } catch (e) {
      // O índice único é global: e-mail de outra equipe (que a RLS esconde) também é recusado aqui.
      if (isUniqueViolation(e, 'users_email_uq')) throw new AppError('EMAIL_IN_USE', 409);
      throw e;
    }
    await this.sessions.revokeOthers(userId, keepSessionId, 'email_change');
  }

  async updateName(userId: string, name: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE users SET name = ${name} WHERE id = ${userId}::uuid AND status = 'active'`;
  }

  async updateBirthDate(userId: string, birthDate: string): Promise<void> {
    try {
      await this.db.client().$executeRaw`UPDATE users SET birth_date = ${birthDate}::date WHERE id = ${userId}::uuid AND status = 'active'`;
    } catch (e) {
      if (raisedText(e, 'AGE_UNDER_18')) throw new AppError('AGE_UNDER_18', 422);
      throw e;
    }
  }

  view(actor: Actor): Promise<unknown> {
    return this.me.me(actor);
  }

  async beginErase(userId: string): Promise<boolean> {
    // 'disabled' também: a conta desativada e parada há 12 meses é apagada pelo trabalho de retenção (a rota 101 só vê conta ativa).
    const n = await this.db.client().$executeRaw`UPDATE users SET status = 'erasing' WHERE id = ${userId}::uuid AND status IN ('active', 'disabled')`;
    await this.db.client().$executeRaw`
      UPDATE sessions SET revoked_at = now(), revoked_reason = 'account_erase' WHERE user_id = ${userId}::uuid AND revoked_at IS NULL`;
    return n === 1;
  }

  markErased(userId: string): Promise<void> {
    return this.db.transaction(async () => {
      await this.db.client().$executeRaw`
        UPDATE users SET status = 'erased', name = ${ERASED_NAME}, email = 'erased-' || id::text || '@invalid', password_hash = NULL,
                         birth_date = NULL, last_login_at = NULL, last_active_at = NULL, inactivity_notice_at = NULL
        WHERE id = ${userId}::uuid AND status IN ('erasing', 'erased')`;
      await this.db.client().$executeRaw`DELETE FROM sessions WHERE user_id = ${userId}::uuid`;
      await this.db.client().$executeRaw`DELETE FROM password_resets WHERE user_id = ${userId}::uuid`;
    });
  }
}

/**
 * Liga as portas PASSWORD_VERIFIER e ACCOUNT_LIFECYCLE para todo módulo (o módulo `privacy` não importa `identity`).
 * Os repositórios e serviços daqui são instâncias próprias, sem estado.
 */
@Global()
@Module({
  imports: [AuditModule],
  providers: [
    PasswordService, UserRepository, SessionRepository, TermsRepository, TermsService, MeService, DbPasswordVerifier, DbAccountLifecycle,
    { provide: PASSWORD_VERIFIER, useExisting: DbPasswordVerifier },
    { provide: ACCOUNT_LIFECYCLE, useExisting: DbAccountLifecycle },
  ],
  exports: [PASSWORD_VERIFIER, ACCOUNT_LIFECYCLE],
})
export class IdentityPortsModule {}
