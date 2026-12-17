import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

@Injectable()
export class PasswordResetRepository {
  constructor(private readonly db: Db) {}

  async insert(userId: string, tokenHash: Buffer): Promise<void> {
    await this.db.client().$executeRaw`
      INSERT INTO password_resets (tenant_id, user_id, token_hash, expires_at)
      VALUES (app_tenant_id(), ${userId}::uuid, ${tokenHash}, now() + make_interval(hours => 1))`;
  }

  /** Pedidos da última hora: limite silencioso contra e-mail em massa para a mesma pessoa. */
  async recentCount(userId: string): Promise<number> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM password_resets WHERE user_id = ${userId}::uuid AND created_at > now() - interval '1 hour'`;
    return r[0]!.n;
  }

  /** O token ainda vale? (sem alterar nada) */
  async isOpen(tokenHash: Buffer): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM password_resets WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > now()`;
    return r.length > 0;
  }

  /** Uso único: só uma chamada recebe o usuário; a outra, em paralelo, recebe null. */
  async consume(tokenHash: Buffer): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ user_id: string }[]>`
      UPDATE password_resets SET used_at = now()
      WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`;
    return r[0]?.user_id ?? null;
  }

  async invalidateOpen(userId: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE password_resets SET used_at = now() WHERE user_id = ${userId}::uuid AND used_at IS NULL`;
  }
}
