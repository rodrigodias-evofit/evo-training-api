import { Module, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ENV } from '../../platform/config/index.js';
import { Db } from '../../platform/db/index.js';
import { enqueueInTx, JobRegistry, SweepRegistry, BossService } from '../../platform/queue/index.js';
import { currentContext } from '../../platform/tenancy/index.js';
import { PdfController } from './api/pdf.controller.js';
import { PdfArtifactsQuery } from './app/artifacts-query.js';
import { PdfPayloadRegistry } from './app/payload-registry.js';
import { MAX_ATTEMPTS, PdfRenderJob } from './app/pdf-render.job.js';
import { PdfRequester } from './app/pdf-requester.js';
import { PdfRoutes } from './app/pdf-routes.js';
import { createPdfClient } from './infra/create-pdf-client.js';
import { PDF_CLIENT } from './infra/pdf.client.js';
import { PdfArtifactsRepository } from './infra/pdf-artifacts.repository.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { PdfPrivacyParticipant } from './app/privacy.participant.js';

/** Artefato `pending` ou `rendering` há mais que isto não teve o trabalho tratado (trabalhador caiu ou a fila perdeu o trabalho). */
export const STUCK_AFTER_SEC = 300;

@Module({
  controllers: [PdfController],
  providers: [
    PdfPrivacyParticipant,
    { provide: PDF_CLIENT, inject: [ENV], useFactory: createPdfClient },
    PdfArtifactsRepository, PdfPayloadRegistry, PdfArtifactsQuery, PdfRequester, PdfRenderJob, PdfRoutes,
  ],
  exports: [PdfRequester, PdfPayloadRegistry, PdfArtifactsQuery, PdfArtifactsRepository], // o repositório: rotas 81 e 82 e o pedido na publicação do WOD (HIST-ET-022)
})
export class PdfModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: PdfPrivacyParticipant,
    private readonly jobs: JobRegistry,
    private readonly sweeps: SweepRegistry,
    private readonly job: PdfRenderJob,
    private readonly repo: PdfArtifactsRepository,
    private readonly boss: BossService,
    private readonly db: Db,
  ) {}

  /** Registro por método (L-27): o trabalhador e o varredor são do módulo; a fila e o corredor são da plataforma. */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    this.jobs.register('pdf.render', (p) => this.job.handle(p));
    this.sweeps.register('pdf.artifacts', (tenantId) => this.sweep(tenantId));
  }

  /** Reenfileira o artefato preso (sem criar outro). Com 3 execuções já gastas, marca `failed` em vez de reenfileirar. */
  private async sweep(tenantId: string): Promise<void> {
    await this.db.transaction(async () => {
      for (const a of await this.repo.stuck(STUCK_AFTER_SEC)) {
        if (a.attempt >= MAX_ATTEMPTS) {
          await this.repo.markFailed(a.id);
          continue;
        }
        await enqueueInTx(this.boss.boss, this.db.client(), 'pdf.render', { tenantId, objectId: a.id, requestId: (currentContext()?.requestId ?? randomUUID()).slice(0, 64) });
        await this.repo.touch(a.id);
      }
    });
  }
}
