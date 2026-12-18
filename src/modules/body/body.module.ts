import { Module, type OnModuleInit } from '@nestjs/common';
import { Clock, SystemClock } from '../../platform/clock/index.js';
import { SyncRegistry } from '../../platform/sync/index.js';
import { AccessModule, ConsentRevokedRegistry } from '../access/index.js';
import { AlbumController } from './album/album.controller.js';
import { BodyFatController } from './api/bodyfat.controller.js';
import { MeasurementsController } from './api/measurements.controller.js';
import { MeasurementConsentRevokedHandler } from './app/measurement-consent-revoked.handler.js';
import { MeasurementHandler } from './app/measurement.handler.js';
import { MeasurementService } from './app/measurement.service.js';
import { MeasurementRepository } from './infra/measurement.repository.js';

/**
 * Medidas corporais (HIST-ET-025), álbum de evolução e estimativa de gordura desligada (HIST-ET-026).
 * O módulo importa só `access`, `media` e `audit`.
 */
@Module({
  imports: [AccessModule],
  controllers: [MeasurementsController, AlbumController, BodyFatController],
  providers: [{ provide: Clock, useClass: SystemClock }, MeasurementRepository, MeasurementService, MeasurementHandler, MeasurementConsentRevokedHandler],
})
export class BodyModule implements OnModuleInit {
  constructor(
    private readonly sync: SyncRegistry,
    private readonly revoked: ConsentRevokedRegistry,
    private readonly measurementHandler: MeasurementHandler,
    private readonly measurementRevoked: MeasurementConsentRevokedHandler,
  ) {}

  /** Registro por método (L-27): a operação `measurement` da sincronização e a revogação de (f) `health_diary` (HIST-ET-025). */
  onModuleInit(): void {
    this.sync.register(this.measurementHandler);
    this.revoked.register(this.measurementRevoked);
  }
}
