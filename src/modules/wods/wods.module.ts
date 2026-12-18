import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/index.js';
import { AthleteWodsController } from './api/athlete-wods.controller.js';
import { CohortsController } from './api/cohorts.controller.js';
import { WodPdfController } from './api/wod-pdf.controller.js';
import { WodsController } from './api/wods.controller.js';
import { BoardService } from './app/board.service.js';
import { CohortService } from './app/cohort.service.js';
import { ConversionService } from './app/conversion.service.js';
import { WodQueryService, WodQueryServiceImpl } from './app/wod-query.service.js';
import { WodService } from './app/wod.service.js';
import { AthleteEquipmentReader, BoardOptInReader } from './domain/athlete-ports.js';
import { NoopWodPdfRequester, WOD_PDF_REQUEST } from './domain/wod-pdf-request.port.js';
import { SqlAthleteEquipmentReader, SqlBoardOptInReader } from './infra/athlete-readers.js';
import { CohortRepository } from './infra/cohort.repository.js';
import { ResultRepository } from './infra/result.repository.js';
import { WodRepository } from './infra/wod.repository.js';

@Module({
  imports: [CatalogModule],
  controllers: [CohortsController, WodsController, WodPdfController, AthleteWodsController], // rotas 81 a 83: contrato do sprint 5 (501)
  providers: [
    CohortRepository, WodRepository, ResultRepository,
    CohortService, WodService, BoardService, ConversionService, WodQueryServiceImpl,
    { provide: WodQueryService, useExisting: WodQueryServiceImpl },
    { provide: WOD_PDF_REQUEST, useClass: NoopWodPdfRequester }, // a HIST-ET-022 troca a implementação
    { provide: BoardOptInReader, useClass: SqlBoardOptInReader },
    { provide: AthleteEquipmentReader, useClass: SqlAthleteEquipmentReader },
  ],
  exports: [WodQueryService],
})
export class WodsModule {}
