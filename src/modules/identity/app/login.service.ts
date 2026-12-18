import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { hmacEmail, newToken } from '../../../platform/crypto/index.js';
import { ENV } from '../../../platform/config/config.module.js';
import type { Env } from '../../../platform/config/config.schema.js';
import { Db, GateService } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { normalizeIp } from '../../../platform/http/index.js';
import { truncateIp } from '../../../platform/logging/index.js';
import { EMAIL_LOCK_LIMIT, IP_LOCK_LIMIT, rolesCsv, rolesFromFlags } from '../domain/roles.js';
import { SessionRepository } from '../infra/session.repository.js';
import { UserRepository } from '../infra/user.repository.js';
import { PasswordService } from './password.service.js';

export interface LoginInput {
  email: string;
  password: string;
  client: 'web' | 'mobile';
  deviceLabel?: string;
  deviceId?: string;
}
export interface LoginResult {
  token: string;
  user: { id: string; name: string; email: string; roles: { admin: boolean; coach: boolean; athlete: boolean } };
  team: { name: string; accentHex: string | null };
}

@Injectable()
export class LoginService implements OnModuleInit {
  private dummyHash = '';

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly db: Db,
    private readonly gate: GateService,
    private readonly passwords: PasswordService,
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly audit: AuditService,
  ) {}

  /** Hash de mentira, com a mesma configuração dos reais: iguala o custo quando o e-mail não existe. */
  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.passwords.hash('senha-de-mentira-para-igualar-o-tempo');
  }

  async login(input: LoginInput, ip: string | undefined, userAgent: string | undefined): Promise<LoginResult> {
    const key = this.env.AUTH_HMAC_KEY;
    const email = input.email.trim().toLowerCase();
    const emailKey = hmacEmail(email, key);
    const ipKey = hmacEmail(`ip:${truncateIp(ip) ?? 'desconhecido'}`, key); // a chave de bloqueio guarda só o HMAC do IP truncado

    const remaining = await Promise.all([this.gate.throttleRemainingSec(emailKey), this.gate.throttleRemainingSec(ipKey)]);
    const lockedFor = Math.max(...remaining);

    const found = await this.gate.userByEmail(email);
    // 'disabled', 'erasing' e 'erased' contam como inexistente (L-42)
    const user = found && found.status === 'active' && found.password_hash ? found : null;
    // Sem transação aberta aqui: a conta de senha é pesada e a conexão do banco fica livre.
    const ok = user
      ? await this.passwords.verify(user.password_hash!, input.password)
      : (await this.passwords.verify(this.dummyHash, input.password), false);

    if (lockedFor > 0) throw new AppError('AUTH_INVALID_CREDENTIALS', 401, [], lockedFor); // senha certa também é recusada

    if (!ok) {
      // A contagem é gravada fora de qualquer transação, antes do erro: o erro não a desfaz.
      const [f, fi] = await Promise.all([
        this.gate.throttleFail(emailKey, EMAIL_LOCK_LIMIT),
        this.gate.throttleFail(ipKey, IP_LOCK_LIMIT),
      ]);
      const lockedSec = Math.max(f.lockedSec, fi.lockedSec);
      if (user) {
        await this.gate.inTenant(user.tenant_id, () =>
          this.db.transaction(() =>
            this.audit.record('auth.login_failed', {
              subjectUserId: user.user_id,
              actor: { kind: 'system' },
              meta: { client: input.client, locked: lockedSec > 0 },
            }),
          ),
        );
      }
      throw new AppError('AUTH_INVALID_CREDENTIALS', 401, [], lockedSec > 0 ? lockedSec : null);
    }

    // Outras tentativas podem ter travado o e-mail enquanto a conta de senha rodava (rajada em paralelo).
    const lockedNow = await this.gate.throttleRemainingSec(emailKey);
    if (lockedNow > 0) throw new AppError('AUTH_INVALID_CREDENTIALS', 401, [], lockedNow);
    const u = user!;
    await this.gate.throttleReset(emailKey); // a chave do IP não zera: só expira
    return this.gate.inTenant(u.tenant_id, () =>
      this.db.transaction(async () => {
        const profile = await this.users.profile(u.user_id);
        if (!profile) throw new AppError('AUTH_INVALID_CREDENTIALS', 401);
        const { token, hash } = newToken(u.tenant_id);
        const sessionId = await this.sessions.insert({
          userId: u.user_id,
          tokenHash: hash,
          client: input.client,
          deviceId: input.deviceId ?? null,
          deviceLabel: input.deviceLabel ?? null,
          userAgent: userAgent ? userAgent.slice(0, 200) : null,
        });
        await this.users.touchLogin(u.user_id);
        const accessIp = normalizeIp(ip);
        if (accessIp) await this.users.recordAccessIp(u.user_id, accessIp); // registro de acesso (Marco Civil, art. 15), guardado 6 meses
        await this.audit.record('auth.login', {
          actor: { kind: 'user', userId: u.user_id, roles: rolesCsv(profile) },
          meta: { client: input.client, sessionId },
        });
        return {
          token,
          user: { id: profile.id, name: profile.name, email: profile.email, roles: rolesFromFlags(profile) },
          team: { name: profile.team_name, accentHex: profile.accent_hex },
        };
      }),
    );
  }
}
