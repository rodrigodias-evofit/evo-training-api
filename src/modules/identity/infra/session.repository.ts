import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { SESSION_TTL_DAYS } from '../domain/roles.js';

export interface NewSession {
  userId: string;
  tokenHash: Buffer;
  client: 'web' | 'mobile';
  deviceId: string | null;
  deviceLabel: string | null;
  userAgent: string | null;
}
export interface OpenSession {
  id: string;
  client: 'web' | 'mobile';
  device_label: string | null;
  last_used_at: Date;
}

@Injectable()
export class SessionRepository {
  constructor(private readonly db: Db) {}

  /** O prazo sai do cliente (SESSION_TTL_DAYS): quem chama não escolhe. */
  async insert(s: NewSession): Promise<string> {
    const ttlDays = SESSION_TTL_DAYS[s.client];
    const rows = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO sessions (tenant_id, user_id, token_hash, client, device_id, device_label, user_agent, expires_at)
      VALUES (app_tenant_id(), ${s.userId}::uuid, ${s.tokenHash}, ${s.client}, ${s.deviceId}::uuid, ${s.deviceLabel},
              ${s.userAgent}, now() + make_interval(days => ${ttlDays}::int))
      RETURNING id`;
    return rows[0]!.id;
  }

  /** Só as abertas e não vencidas. */
  listOpen(userId: string): Promise<OpenSession[]> {
    return this.db.client().$queryRaw<OpenSession[]>`
      SELECT id, client, device_label, last_used_at FROM sessions
      WHERE user_id = ${userId}::uuid AND revoked_at IS NULL AND expires_at > now()
        AND last_used_at > now() - interval '30 days'
      ORDER BY last_used_at DESC, id`;
  }

  /** Devolve o id se revogou; null se não achou (inexistente, de outro usuário, de outra equipe ou já revogada). */
  async revokeOne(sessionId: string, userId: string, reason: string): Promise<string | null> {
    const rows = await this.db.client().$queryRaw<{ id: string }[]>`
      UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
      WHERE id = ${sessionId}::uuid AND user_id = ${userId}::uuid AND revoked_at IS NULL
      RETURNING id`;
    return rows[0]?.id ?? null;
  }

  async revokeOthers(userId: string, keepSessionId: string, reason: string): Promise<string[]> {
    const rows = await this.db.client().$queryRaw<{ id: string }[]>`
      UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
      WHERE user_id = ${userId}::uuid AND id <> ${keepSessionId}::uuid AND revoked_at IS NULL
      RETURNING id`;
    return rows.map((r) => r.id);
  }

  /** Encerra todas as sessões abertas do usuário (redefinição de senha, desativação). */
  async revokeAll(userId: string, reason: string): Promise<string[]> {
    const rows = await this.db.client().$queryRaw<{ id: string }[]>`
      UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
      WHERE user_id = ${userId}::uuid AND revoked_at IS NULL
      RETURNING id`;
    return rows.map((r) => r.id);
  }
}
