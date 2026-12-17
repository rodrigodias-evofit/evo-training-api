import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/index.js';
import { CohortsController } from './api/cohorts.controller.js';
import { WodsController } from './api/wods.controller.js';
import { BoardService } from './app/board.service.js';
import { CohortService } from './app/cohort.service.js';
import { ConversionService } from './app/conversion.service.js';
import { WodQueryService, WodQueryServiceImpl } from './app/wod-query.service.js';
import { WodService } from './app/wod.service.js';
import { AthleteEquipmentReader, BoardOptInReader } from './domain/athlete-ports.js';
import { NoopWodPdfRequester, WOD_PDF_REQUEST } from './domain/wod-pdf-request.port.js';
import { CohortRepository } from './infra/cohort.repository.js';
import { ProvisionalAthleteEquipmentReader, ProvisionalBoardOptInReader } from './infra/provisional-athlete-readers.js';
import { ResultRepository } from './infra/result.repository.js';
import { WodRepository } from './infra/wod.repository.js';

@Module({
  imports: [CatalogModule],
  controllers: [CohortsController, WodsController],
  providers: [
    CohortRepository, WodRepository, ResultRepository,
    CohortService, WodService, BoardService, ConversionService, WodQueryServiceImpl,
    { provide: WodQueryService, useExisting: WodQueryServiceImpl },
    { provide: WOD_PDF_REQUEST, useClass: NoopWodPdfRequester }, // a HIST-ET-022 troca a implementação
    // PONTO DE LIGAÇÃO da HIST-ET-011: troque `useClass` por consultas SQL a `athlete_profiles.show_on_board` e `athlete_equipment`.
    { provide: BoardOptInReader, useClass: ProvisionalBoardOptInReader },
    { provide: AthleteEquipmentReader, useClass: ProvisionalAthleteEquipmentReader },
  ],
  exports: [WodQueryService],
})
export class WodsModule {}
