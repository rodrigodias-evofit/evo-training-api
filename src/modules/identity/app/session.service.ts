import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { SessionRepository } from '../infra/session.repository.js';

@Injectable()
export class SessionService {
  constructor(
    private readonly db: Db,
    private readonly sessions: SessionRepository,
    private readonly audit: AuditService,
  ) {}

  logout(actor: Actor): Promise<void> {
    return this.db.transaction(async () => {
      const id = await this.sessions.revokeOne(actor.sessionId, actor.userId, 'logout');
      if (id) await this.audit.record('auth.logout', { meta: { sessionId: id } });
    });
  }

  list(actor: Actor) {
    return this.db.transaction(async () => {
      const rows = await this.sessions.listOpen(actor.userId);
      return rows.map((r) => ({
        id: r.id,
        client: r.client,
        deviceLabel: r.device_label,
        lastUsedAt: r.last_used_at.toISOString(),
        current: r.id === actor.sessionId,
      }));
    });
  }

  /** Sessão de outro usuário, de outra equipe ou inexistente: 404 e nada é revogado. */
  revoke(actor: Actor, sessionId: string): Promise<void> {
    return this.db.transaction(async () => {
      const id = await this.sessions.revokeOne(sessionId, actor.userId, 'revoked_by_user');
      if (!id) throw new AppError('NOT_FOUND', 404);
      await this.audit.record('auth.logout', { meta: { sessionId: id } });
    });
  }

  revokeOthers(actor: Actor): Promise<void> {
    return this.db.transaction(async () => {
      const ids = await this.sessions.revokeOthers(actor.userId, actor.sessionId, 'revoked_by_user');
      for (const id of ids) await this.audit.record('auth.logout', { meta: { sessionId: id } });
    });
  }
}
