import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { type InviteDto, type InviteRoles, type InviteState } from '../domain/invite.js';

export interface InviteRow {
  id: string;
  email: string;
  is_admin: boolean;
  is_coach: boolean;
  is_athlete: boolean;
  coach_id: string | null;
  created_by: string | null;
  created_at: Date;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
  state: InviteState;
}

export const toInviteDto = (r: InviteRow): InviteDto => ({
  id: r.id,
  email: r.email,
  roles: { admin: r.is_admin, coach: r.is_coach, athlete: r.is_athlete },
  coachId: r.coach_id,
  state: r.state,
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at.toISOString(),
  usedAt: r.used_at ? r.used_at.toISOString() : null,
  revokedAt: r.revoked_at ? r.revoked_at.toISOString() : null,
});

/** Todas as consultas rodam na transação atual, com a equipe do contexto (RLS). Nenhuma devolve o hash nem o token. */
@Injectable()
export class InviteRepository {
  constructor(private readonly db: Db) {}

  async teamName(): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ name: string }[]>`SELECT name FROM teams WHERE id = app_tenant_id()`;
    return r[0]?.name ?? null;
  }

  /** O treinador do aluno precisa ser treinador ativo desta equipe. */
  async isActiveCoach(userId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM users WHERE id = ${userId}::uuid AND is_coach AND status = 'active'`;
    return r.length > 0;
  }

  async insert(i: { email: string; roles: InviteRoles; coachId: string | null; tokenHash: Buffer; createdBy: string | null }): Promise<InviteRow> {
    const r = await this.db.client().$queryRaw<InviteRow[]>`
      INSERT INTO invites (tenant_id, email, is_admin, is_coach, is_athlete, coach_id, token_hash, expires_at, created_by)
      VALUES (app_tenant_id(), ${i.email}, ${i.roles.admin}, ${i.roles.coach}, ${i.roles.athlete}, ${i.coachId}::uuid, ${i.tokenHash},
              now() + make_interval(hours => 72), ${i.createdBy}::uuid)
      RETURNING id, email, is_admin, is_coach, is_athlete, coach_id, created_by, created_at, expires_at, used_at, revoked_at,
              CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
              WHEN expires_at <= now() THEN 'expired' ELSE 'open' END AS state`;
    return r[0]!;
  }

  /** Convite aberto (não usado, não revogado) vencido ainda ocupa o índice parcial: revoga para liberar o e-mail. */
  async revokeExpiredOpen(email: string): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE invites SET revoked_at = now()
      WHERE email = ${email} AND used_at IS NULL AND revoked_at IS NULL AND expires_at <= now()`;
  }

  /** Revoga o convite aberto do e-mail (reenvio). */
  async revokeOpenByEmail(email: string): Promise<number> {
    return this.db.client().$executeRaw`
      UPDATE invites SET revoked_at = now() WHERE email = ${email} AND used_at IS NULL AND revoked_at IS NULL`;
  }

  async byId(id: string, forUpdate = false): Promise<InviteRow | null> {
    const r = forUpdate
      ? await this.db.client().$queryRaw<InviteRow[]>`
          SELECT id, email, is_admin, is_coach, is_athlete, coach_id, created_by, created_at, expires_at, used_at, revoked_at,
              CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
              WHEN expires_at <= now() THEN 'expired' ELSE 'open' END AS state
          FROM invites WHERE id = ${id}::uuid FOR UPDATE`
      : await this.db.client().$queryRaw<InviteRow[]>`
          SELECT id, email, is_admin, is_coach, is_athlete, coach_id, created_by, created_at, expires_at, used_at, revoked_at,
              CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
              WHEN expires_at <= now() THEN 'expired' ELSE 'open' END AS state
          FROM invites WHERE id = ${id}::uuid`;
    return r[0] ?? null;
  }

  /** Busca pelo hash do segredo. Com `forUpdate`, o segundo aceite simultâneo espera e depois vê `used_at`. */
  async byTokenHash(hash: Buffer, forUpdate = false): Promise<InviteRow | null> {
    const r = forUpdate
      ? await this.db.client().$queryRaw<InviteRow[]>`
          SELECT id, email, is_admin, is_coach, is_athlete, coach_id, created_by, created_at, expires_at, used_at, revoked_at,
              CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
              WHEN expires_at <= now() THEN 'expired' ELSE 'open' END AS state
          FROM invites WHERE token_hash = ${hash} FOR UPDATE`
      : await this.db.client().$queryRaw<InviteRow[]>`
          SELECT id, email, is_admin, is_coach, is_athlete, coach_id, created_by, created_at, expires_at, used_at, revoked_at,
              CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
              WHEN expires_at <= now() THEN 'expired' ELSE 'open' END AS state
          FROM invites WHERE token_hash = ${hash}`;
    return r[0] ?? null;
  }

  async markUsed(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE invites SET used_at = now() WHERE id = ${id}::uuid AND used_at IS NULL`;
  }

  async revoke(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE invites SET revoked_at = now() WHERE id = ${id}::uuid AND revoked_at IS NULL`;
  }

  async list(state: InviteState | undefined, cursor: { createdAt: string; id: string } | null, limit: number): Promise<InviteRow[]> {
    return this.db.client().$queryRaw<InviteRow[]>`
      SELECT * FROM (
        SELECT id, email, is_admin, is_coach, is_athlete, coach_id, created_by, created_at, expires_at, used_at, revoked_at,
              CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
              WHEN expires_at <= now() THEN 'expired' ELSE 'open' END AS state
        FROM invites) i
      WHERE (${state ?? null}::text IS NULL OR i.state = ${state ?? null}::text)
        AND (${cursor?.createdAt ?? null}::timestamptz IS NULL
             OR (i.created_at, i.id) < (${cursor?.createdAt ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
      ORDER BY i.created_at DESC, i.id DESC LIMIT ${limit + 1}::int`;
  }
}
