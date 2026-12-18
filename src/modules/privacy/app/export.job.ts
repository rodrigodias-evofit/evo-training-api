import { Inject, Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { seal, type KeyRing } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import { PersonalDataRegistry, type ExportEntry } from '../../../platform/privacy/index.js';
import type { JobPayload } from '../../../platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/index.js';
import { ExportRepository } from '../infra/export.repository.js';
import { PRIVACY_KEYRING } from './export.service.js';
import { buildExportZip, ExportTooLarge } from './zip.js';
import { createHash } from 'node:crypto';

const READY_MS = 48 * 3600_000;
export const DEFAULT_EXPORT_MAX_BYTES = 300 * 1024 * 1024;
export const exportKey = (tenantId: string, exportId: string): string => `${tenantId}/exports/${exportId}.bin`;

/**
 * Trabalho `privacy.export` (HIST-ET-027). Sem transação longa: cada leitura dos participantes abre a sua transação curta.
 * 1. `running` (ou `failed` com ACCOUNT_ERASING se o usuário não está ativo). 2. ZIP (fflate). 3. Cifra (envelope) e grava `<equipe>/exports/<id>.bin`.
 * 4. `ready` só com o usuário ainda ativo; senão apaga o objeto e termina `failed` com ACCOUNT_ERASING.
 * Erro inesperado depois do passo 1 (leitura, cifra, armazenamento ou banco): o pedido termina `failed` com EXPORT_FAILED, o objeto (se
 * chegou a ser gravado) é apagado e só então o erro sobe. Assim o pedido não fica `running` até a varredura e o aluno pode pedir de novo.
 * A nova tentativa da fila encontra `failed` e não refaz nada.
 * O registro leva só o código do resultado, nunca id, nome, caminho ou conteúdo.
 */
@Injectable()
export class ExportJob {
  private readonly log = new Logger('PrivacyExport');

  constructor(
    private readonly db: Db,
    private readonly repo: ExportRepository,
    private readonly registry: PersonalDataRegistry,
    private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
    @Inject(PRIVACY_KEYRING) private readonly ring: KeyRing,
  ) {}

  async handle(p: JobPayload): Promise<void> {
    const exportId = p.objectId;
    const start = await this.db.transaction(async () => {
      const row = await this.repo.lockForJob(exportId);
      if (!row || (row.status !== 'queued' && row.status !== 'running')) return null;
      if (!row.user_active) {
        await this.repo.setStatus(exportId, 'failed', this.clock.now(), 'ACCOUNT_ERASING');
        return null;
      }
      await this.repo.setStatus(exportId, 'running', this.clock.now());
      return { userId: row.user_id };
    });
    if (!start) {
      this.log.log('EXPORT result=SKIPPED');
      return;
    }
    const key = exportKey(p.tenantId, exportId);
    try {
      await this.produce(exportId, start.userId, key);
    } catch (e) {
      await this.failUnexpected(exportId, key);
      throw e;
    }
  }

  private async produce(exportId: string, userId: string, key: string): Promise<void> {
    let zip: Buffer;
    try {
      zip = (await buildExportZip(this.entries(userId, exportId), {
        userId, generatedAt: this.clock.now(), contactEmail: this.env.PRIVACY_CONTACT_EMAIL ?? '', maxBytes: this.env.EXPORT_MAX_BYTES ?? DEFAULT_EXPORT_MAX_BYTES,
      })).zip;
    } catch (e) {
      if (!(e instanceof ExportTooLarge)) throw e;
      await this.db.transaction(() => this.repo.setStatus(exportId, 'failed', this.clock.now(), 'EXPORT_TOO_LARGE'));
      this.log.warn('EXPORT result=EXPORT_TOO_LARGE');
      return;
    }
    const sealed = seal(zip, exportId, this.ring);
    await this.store.put(key, sealed.ciphertext, { contentType: 'application/octet-stream' });
    const now = this.clock.now();
    const ok = await this.db.transaction(() =>
      this.repo.markReady(exportId, userId, {
        key, bytes: zip.length, sha256: createHash('sha256').update(zip).digest(), dekWrapped: sealed.dekWrapped, nonce: sealed.nonce,
        keyVersion: sealed.keyVersion, expiresAt: new Date(now.getTime() + READY_MS), now,
      }),
    );
    if (ok) {
      this.log.log('EXPORT result=READY');
      return;
    }
    // O apagamento da conta começou no meio: nenhum arquivo fica.
    await this.store.delete(key);
    await this.db.transaction(() => this.repo.setStatus(exportId, 'failed', this.clock.now(), 'ACCOUNT_ERASING'));
    this.log.warn('EXPORT result=ACCOUNT_ERASING');
  }

  /**
   * Só o pedido ainda `running` vira `failed` (EXPORT_FAILED), e só então o objeto, se chegou a ser gravado, é apagado.
   * Se o estado não pôde ser gravado, o pedido segue `running` e a varredura o devolve à fila (o objeto é regravado na mesma chave).
   * Nenhuma dessas falhas esconde o erro original, que o chamador relança.
   */
  private async failUnexpected(exportId: string, key: string): Promise<void> {
    const failed = await this.db
      .transaction(() => this.repo.failIfRunning(exportId, 'EXPORT_FAILED', this.clock.now()))
      .catch(() => { this.log.error('EXPORT errorCode=EXPORT_STATUS_FAILED'); return false; });
    if (failed) await this.store.delete(key).catch(() => this.log.error('EXPORT errorCode=EXPORT_CLEANUP_FAILED'));
    this.log.error('EXPORT result=EXPORT_FAILED');
  }

  private async *entries(userId: string, exportRequestId: string): AsyncIterable<ExportEntry> {
    for (const participant of this.registry.all()) yield* participant.export(userId, { exportRequestId });
  }
}
