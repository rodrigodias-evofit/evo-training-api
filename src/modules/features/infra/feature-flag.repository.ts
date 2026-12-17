import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

/** Roda na transação atual. A leitura vale para o papel `app`; só `evo_ops` atualiza. */
@Injectable()
export class FeatureFlagRepository {
  constructor(private readonly db: Db) {}

  async all(): Promise<{ key: string; enabled: boolean }[]> {
    return this.db.client().$queryRaw<{ key: string; enabled: boolean }[]>`SELECT key, enabled FROM feature_flags`;
  }

  async one(key: string): Promise<boolean | null> {
    const r = await this.db.client().$queryRaw<{ enabled: boolean }[]>`SELECT enabled FROM feature_flags WHERE key = ${key}`;
    return r[0]?.enabled ?? null;
  }

  /** Só o papel evo_ops tem UPDATE (em enabled, updated_at e updated_by). Devolve as linhas afetadas. */
  async set(key: string, enabled: boolean, updatedBy: string): Promise<number> {
    return this.db.client().$executeRaw`UPDATE feature_flags SET enabled = ${enabled}, updated_at = now(), updated_by = ${updatedBy} WHERE key = ${key}`;
  }
}
