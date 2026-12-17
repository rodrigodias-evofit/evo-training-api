import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { newToken, parseToken } from '../../../platform/crypto/index.js';
import { Db, GateService } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { PasswordResetRepository } from '../infra/password-reset.repository.js';
import { SessionRepository } from '../infra/session.repository.js';
import { UserRepository } from '../infra/user.repository.js';
import { InviteMailer } from './invite-mailer.js';
import { normalizeEmail } from './invite.service.js';
import { PasswordService } from './password.service.js';

const MIN_RESPONSE_MS = 300;
const MAX_REQUESTS_PER_HOUR = 5; // por usuário; acima disso o pedido segue em silêncio, sem novo e-mail
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Rotas 3 e 4 (públicas). */
@Injectable()
export class PasswordResetService {
  private readonly log = new Logger('PasswordReset');

  constructor(
    private readonly db: Db,
    private readonly gate: GateService,
    private readonly resets: PasswordResetRepository,
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwords: PasswordService,
    private readonly mailer: InviteMailer,
    private readonly audit: AuditService,
  ) {}

  /** Responde igual, e em pelo menos 300 ms, com e sem e-mail cadastrado. Nenhum erro interno muda a resposta. */
  async request(rawEmail: string): Promise<void> {
    await Promise.all([this.work(rawEmail), sleep(MIN_RESPONSE_MS)]);
  }

  private async work(rawEmail: string): Promise<void> {
    try {
      let email: string;
      try {
        email = normalizeEmail(rawEmail);
      } catch {
        return; // e-mail malformado: mesma resposta, sem trabalho
      }
      const found = await this.gate.userByEmail(email);
      if (!found || found.status !== 'active' || !found.password_hash) return;
      const issued = await this.gate.inTenant(found.tenant_id, () =>
        this.db.transaction(async () => {
          if ((await this.resets.recentCount(found.user_id)) >= MAX_REQUESTS_PER_HOUR) return null;
          const { token, hash } = newToken(found.tenant_id);
          await this.resets.insert(found.user_id, hash);
          await this.audit.record('auth.password_reset', {
            actor: { kind: 'system' },
            subjectUserId: found.user_id,
            meta: { phase: 'requested' },
          });
          return token;
        }),
      );
      if (issued) await this.mailer.sendReset(email, issued); // fora da transação
    } catch {
      this.log.error('falha ao processar pedido de redefinição'); // texto fixo: nada do pedido vai ao registro
    }
  }

  async confirm(rawToken: string, newPassword: string): Promise<void> {
    const parsed = parseToken(rawToken.trim());
    if (!parsed) throw new AppError('TOKEN_INVALID', 410);
    const stillOpen = await this.gate.inTenant(parsed.tenantId, () => this.db.transaction(() => this.resets.isOpen(parsed.hash)));
    if (!stillOpen) throw new AppError('TOKEN_INVALID', 410);
    this.passwords.assertStrong(newPassword);
    const hash = await this.passwords.hash(newPassword); // antes da transação
    await this.gate.inTenant(parsed.tenantId, () =>
      this.db.transaction(async () => {
        // Uso único: o UPDATE condicional deixa só uma de duas chamadas simultâneas passar.
        const userId = await this.resets.consume(parsed.hash);
        if (!userId) throw new AppError('TOKEN_INVALID', 410);
        if (!(await this.users.setPasswordIfActive(userId, hash))) throw new AppError('TOKEN_INVALID', 410);
        await this.resets.invalidateOpen(userId);
        await this.sessions.revokeAll(userId, 'password_reset'); // encerra todas as sessões
        await this.audit.record('auth.password_reset', { actor: { kind: 'system' }, subjectUserId: userId, meta: { phase: 'confirmed' } });
      }),
    );
  }
}
