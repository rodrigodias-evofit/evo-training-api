import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { ENV } from '../../../platform/config/config.module.js';
import type { Env } from '../../../platform/config/config.schema.js';
import { hmacEmail } from '../../../platform/crypto/index.js';
import { Db, GateService } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { EMAIL_LOCK_LIMIT, rolesFromFlags } from '../domain/roles.js';
import { SessionRepository } from '../infra/session.repository.js';
import { UserRepository } from '../infra/user.repository.js';
import { PasswordService } from './password.service.js';
import { TermsService } from './terms.service.js';

@Injectable()
export class MeService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly gate: GateService,
    private readonly db: Db,
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwords: PasswordService,
    private readonly terms: TermsService,
    private readonly audit: AuditService,
  ) {}

  me(actor: Actor) {
    return this.db.transaction(async () => {
      const p = await this.users.profile(actor.userId);
      if (!p) throw new AppError('AUTH_REQUIRED', 401);
      const roles = rolesFromFlags(p);
      return {
        user: { id: p.id, name: p.name, email: p.email, roles },
        roles,
        team: { name: p.team_name, accentHex: p.accent_hex },
        termsPending: await this.terms.pending(actor),
      };
    });
  }

  async changePassword(actor: Actor, currentPassword: string, newPassword: string): Promise<void> {
    this.passwords.assertStrong(newPassword);
    // Quem roubou uma sessão não pode adivinhar a senha por aqui: mesma trava do login, com chave própria.
    const lockKey = hmacEmail(`troca:${actor.userId}`, this.env.AUTH_HMAC_KEY);
    const lockedSec = await this.gate.throttleRemainingSec(lockKey);
    if (lockedSec > 0) throw new AppError('RATE_LIMITED', 429, [], lockedSec);
    const current = await this.db.transaction(() => this.users.passwordHash(actor.userId));
    // As contas de senha rodam aqui, com a transação já fechada.
    const ok = current ? await this.passwords.verify(current, currentPassword) : false;
    if (!ok) {
      await this.gate.throttleFail(lockKey, EMAIL_LOCK_LIMIT);
      throw new AppError('PASSWORD_INVALID', 422);
    }
    await this.gate.throttleReset(lockKey);
    const next = await this.passwords.hash(newPassword);
    await this.db.transaction(async () => {
      await this.users.setPassword(actor.userId, next);
      await this.sessions.revokeOthers(actor.userId, actor.sessionId, 'password_change');
      await this.audit.record('auth.password_reset', { meta: { phase: 'changed' } });
    });
  }
}
