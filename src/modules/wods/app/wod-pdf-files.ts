import { Inject, Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { OBJECT_STORE, StorageNotFound, type ObjectStore } from '../../../platform/storage/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { PdfArtifactsRepository, pdfMetaOf, type ArtifactRow, type PdfMeta, type PdfSubjectAccess } from '../../pdf/index.js';
import { WodPdfProvider } from './wod-pdf-payload.provider.js';

/** Estado do PDF do WOD na rota 81 com `meta=1` (`WodPdfMeta`): a mesma regra da semana, sem `deliveredAt`. */
export type WodPdfMeta = Omit<PdfMeta, 'deliveredAt'>;
export interface WodPdfFile { bytes: Buffer; fileName: string; sha256Hex: string }

/**
 * Rota 81 (HIST-ET-022). O acesso é o do provedor `wod` (404 antes de qualquer outra resposta); vale o último artefato do WOD.
 * Para o aluno, `qa_failed` é `failed`, sem motivo nem problemas (L-109, L-119).
 */
@Injectable()
export class WodPdfFiles {
  constructor(
    private readonly db: Db,
    private readonly artifacts: PdfArtifactsRepository,
    private readonly provider: WodPdfProvider,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  meta(actor: Actor, wodId: string): Promise<WodPdfMeta> {
    return this.db.transaction(async () => {
      const { access, last } = await this.load(actor, wodId);
      const { deliveredAt, ...meta } = pdfMetaOf(last, access);
      void deliveredAt; // o WOD não tem entrega
      return meta;
    });
  }

  /** A leitura do arquivo acontece fora da transação. */
  async file(actor: Actor, wodId: string): Promise<WodPdfFile> {
    const { access, last } = await this.db.transaction(() => this.load(actor, wodId));
    if (last?.status === 'qa_failed' && access.viewer === 'coach') {
      const { problems } = pdfMetaOf(last, access);
      throw new AppError('PDF_QA_FAILED', 409, [{ problems }]);
    }
    if (last?.status !== 'ready' || !last.storageKey || !last.fileName || !last.sha256) throw new AppError('PDF_NOT_READY', 409); // inclui qa_failed para o aluno
    try {
      return { bytes: await this.store.get(last.storageKey), fileName: last.fileName, sha256Hex: last.sha256.toString('hex') };
    } catch (e) {
      if (e instanceof StorageNotFound) throw new AppError('PDF_NOT_READY', 409); // o objeto sumiu do armazenamento
      throw e;
    }
  }

  private async load(actor: Actor, wodId: string): Promise<{ access: PdfSubjectAccess; last: ArtifactRow | null }> {
    const access = await this.provider.authorize(actor, wodId);
    return { access, last: await this.artifacts.latestByWod(wodId) };
  }
}
