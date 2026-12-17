import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { RoleFlags } from '../domain/roles.js';

export interface UserProfile extends RoleFlags {
  id: string;
  name: string;
  email: string;
  team_name: string;
  accent_hex: string | null;
}

/** Todas as consultas rodam na transação atual (com a equipe do contexto). */
@Injectable()
export class UserRepository {
  constructor(private readonly db: Db) {}

  async profile(userId: string): Promise<UserProfile | null> {
    const rows = await this.db.client().$queryRaw<UserProfile[]>`
      SELECT u.id, u.name, u.email, u.is_admin, u.is_coach, u.is_athlete, t.name AS team_name, t.accent_hex
      FROM users u JOIN teams t ON t.id = u.tenant_id
      WHERE u.id = ${userId}::uuid`;
    return rows[0] ?? null;
  }

  async passwordHash(userId: string): Promise<string | null> {
    const rows = await this.db.client().$queryRaw<{ password_hash: string | null }[]>`
      SELECT password_hash FROM users WHERE id = ${userId}::uuid AND status = 'active'`;
    return rows[0]?.password_hash ?? null;
  }

  async setPassword(userId: string, hash: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE users SET password_hash = ${hash} WHERE id = ${userId}::uuid`;
  }

  async touchLogin(userId: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE users SET last_login_at = now() WHERE id = ${userId}::uuid`;
  }
}
