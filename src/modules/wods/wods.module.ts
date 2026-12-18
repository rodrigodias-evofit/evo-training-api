import { Module, type OnModuleInit } from '@nestjs/common';
import { OfflinePackRegistry, SyncRegistry } from '../../platform/sync/index.js';
import { CatalogModule } from '../catalog/index.js';
import { PdfModule, PdfPayloadRegistry } from '../pdf/index.js';
import { AthleteWodsController } from './api/athlete-wods.controller.js';
import { CohortsController } from './api/cohorts.controller.js';
import { WodPdfController } from './api/wod-pdf.controller.js';
import { WodsController } from './api/wods.controller.js';
import { AthleteWodMapper } from './app/athlete-wod.mapper.js';
import { BoardService } from './app/board.service.js';
import { CohortService } from './app/cohort.service.js';
import { ConversionService } from './app/conversion.service.js';
import { WodOfflineSection } from './app/wod-offline-section.js';
import { WodPdfFiles } from './app/wod-pdf-files.js';
import { WodPdfProvider } from './app/wod-pdf-payload.provider.js';
import { WodPdfRequester } from './app/wod-pdf-requester.js';
import { WodQueryService, WodQueryServiceImpl } from './app/wod-query.service.js';
import { WodResultHandler } from './app/wod-result.handler.js';
import { WodService } from './app/wod.service.js';
import { AthleteEquipmentReader, BoardOptInReader } from './domain/athlete-ports.js';
import { WOD_PDF_REQUEST } from './domain/wod-pdf-request.port.js';
import { SqlAthleteEquipmentReader, SqlBoardOptInReader } from './infra/athlete-readers.js';
import { CohortRepository } from './infra/cohort.repository.js';
import { ResultRepository } from './infra/result.repository.js';
import { WodPdfSourceRepository } from './infra/wod-pdf-source.repository.js';
import { WodRepository } from './infra/wod.repository.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { WodsPrivacyParticipant } from './app/privacy.participant.js';

@Module({
  imports: [CatalogModule, PdfModule],
  controllers: [CohortsController, WodsController, WodPdfController, AthleteWodsController],
  providers: [
    WodsPrivacyParticipant,
    CohortRepository, WodRepository, ResultRepository, WodPdfSourceRepository,
    CohortService, WodService, BoardService, ConversionService, WodQueryServiceImpl,
    { provide: WodQueryService, useExisting: WodQueryServiceImpl },
    // HIST-ET-022: PDF do WOD (pedido na publicação, rotas 81 e 82), resultado na sincronização e seção `wods` do pacote.
    WodPdfRequester, WodPdfFiles, WodPdfProvider, AthleteWodMapper, WodOfflineSection, WodResultHandler,
    { provide: WOD_PDF_REQUEST, useExisting: WodPdfRequester },
    { provide: BoardOptInReader, useClass: SqlBoardOptInReader },
    { provide: AthleteEquipmentReader, useClass: SqlAthleteEquipmentReader },
  ],
  exports: [WodQueryService],
})
export class WodsModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: WodsPrivacyParticipant,
    private readonly pdfRegistry: PdfPayloadRegistry,
    private readonly pdfProvider: WodPdfProvider,
    private readonly sync: SyncRegistry,
    private readonly resultHandler: WodResultHandler,
    private readonly packs: OfflinePackRegistry,
    private readonly packSection: WodOfflineSection,
  ) {}

  /** Registro por método (L-27): o módulo `pdf` e o pacote do módulo `training` não importam `wods`. */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    this.pdfRegistry.register('wod', this.pdfProvider);
    this.sync.register(this.resultHandler);
    this.packs.register(this.packSection);
  }
}
