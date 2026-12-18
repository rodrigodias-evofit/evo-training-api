import { Injectable } from '@nestjs/common';
import type { TxClient } from '../../../platform/db/index.js';
import { BossService, enqueueInTx } from '../../../platform/queue/index.js';
import { PdfArtifactsRepository } from '../infra/pdf-artifacts.repository.js';

/**
 * Forma da `PdfRequestPort` da HIST-ET-015 (o módulo `weeks` a injeta por `PDF_REQUESTER`, sem importar este arquivo).
 * Cria o artefato `pending` e enfileira `pdf.render` na MESMA transação da aprovação, sem rede. Falha em qualquer um desfaz a aprovação.
 */
@Injectable()
export class PdfRequester {
  /** A rota 56 devolve `pdfStatus: 'pending'`. */
  readonly statusAfterRequest = 'pending' as const;

  constructor(private readonly repo: PdfArtifactsRepository, private readonly boss: BossService) {}

  async requestWeekPdf(tx: TxClient, i: { tenantId: string; versionId: string; requestId: string }): Promise<void> {
    await this.create(tx, i);
  }

  /** Também usada pela rota 59. O `objectId` do trabalho é o id do artefato (L-40): ele acerta o registro mesmo se a versão sumir. */
  async create(tx: TxClient, i: { tenantId: string; versionId: string; requestId: string }): Promise<string> {
    const artifactId = await this.repo.insertPending(tx, { tenantId: i.tenantId, kind: 'week', weekVersionId: i.versionId });
    await enqueueInTx(this.boss.boss, tx, 'pdf.render', { tenantId: i.tenantId, objectId: artifactId, requestId: i.requestId.slice(0, 64) });
    return artifactId;
  }
}
