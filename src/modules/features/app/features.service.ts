import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { Db } from '../../../platform/db/index.js';
import type { FlagKey, FlagReader } from '../../../platform/features/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { FeatureFlagRepository } from '../infra/feature-flag.repository.js';

export const FLAG_KEYS: readonly FlagKey[] = ['real_photo_ai', 'body_fat_estimate'];

@Injectable()
export class FeaturesService implements FlagReader {
  constructor(
    private readonly db: Db,
    private readonly repo: FeatureFlagRepository,
    private readonly audit: AuditService,
  ) {}

  private run<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.hasTransaction() ? fn() : this.db.transaction(fn);
  }

  /** Sem cache: o valor lido é o do banco naquele instante. Chave ausente ou desconhecida vale como desligada. */
  isEnabled(key: FlagKey): Promise<boolean> {
    return this.run(async () => (await this.repo.one(key)) === true);
  }

  all(): Promise<{ realPhotoAi: boolean; bodyFatEstimate: boolean }> {
    return this.run(async () => {
      const on = new Set((await this.repo.all()).filter((r) => r.enabled).map((r) => r.key));
      return { realPhotoAi: on.has('real_photo_ai'), bodyFatEstimate: on.has('body_fat_estimate') };
    });
  }

  /**
   * Só o comando do operador chama, dentro de `Db.globalTransaction` (papel evo_ops, sem equipe; a regra BR-7 só deixa `src/cli` abri-la).
   * Sem essa transação, ou com equipe no contexto, recusa: o papel `app` não tem UPDATE em `feature_flags`. A linha de auditoria sai na mesma transação.
   */
  async setFlag(key: FlagKey, enabled: boolean, updatedBy: string): Promise<void> {
    if (!this.db.hasTransaction() || currentContext()?.tenantId) throw new Error('FLAG_SET_REQUIRES_GLOBAL_TX');
    const n = await this.repo.set(key, enabled, updatedBy);
    if (n !== 1) throw new Error('FLAG_NOT_FOUND');
    await this.audit.record('flag.change', { actor: { kind: 'operator' }, meta: { key, enabled } });
  }
}
