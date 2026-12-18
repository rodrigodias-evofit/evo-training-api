import { Module, type OnModuleInit } from '@nestjs/common';
import { Clock, SystemClock } from '../../platform/clock/index.js';
import { SyncRegistry } from '../../platform/sync/index.js';
import { AccessModule, ConsentRevokedRegistry } from '../access/index.js';
import { MediaModule, PhotoPolicyRegistry } from '../media/index.js';
import { AlbumConsentRevokedHandler } from './album/album-consent-revoked.handler.js';
import { AlbumPhotoPolicy } from './album/album-policy.js';
import { AlbumController } from './album/album.controller.js';
import { AlbumService } from './album/album.service.js';
import { CompareService } from './album/compare.service.js';
import { BodyFatController } from './api/bodyfat.controller.js';
import { MeasurementsController } from './api/measurements.controller.js';
import { MeasurementConsentRevokedHandler } from './app/measurement-consent-revoked.handler.js';
import { MeasurementHandler } from './app/measurement.handler.js';
import { MeasurementService } from './app/measurement.service.js';
import { MeasurementRepository } from './infra/measurement.repository.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { BodyPrivacyParticipant } from './app/privacy.participant.js';

/**
 * Medidas corporais (HIST-ET-025), álbum de evolução e estimativa de gordura desligada (HIST-ET-026).
 * O módulo importa só `access`, `media` e `audit`. Não importa `ai`: a rota 96 nunca chama a IA.
 */
@Module({
  imports: [AccessModule, MediaModule],
  controllers: [MeasurementsController, AlbumController, BodyFatController],
  providers: [
    BodyPrivacyParticipant,
    { provide: Clock, useClass: SystemClock },
    // HIST-ET-025
    MeasurementRepository, MeasurementService, MeasurementHandler, MeasurementConsentRevokedHandler,
    // HIST-ET-026
    AlbumPhotoPolicy, AlbumService, CompareService, AlbumConsentRevokedHandler,
  ],
})
export class BodyModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: BodyPrivacyParticipant,
    private readonly sync: SyncRegistry,
    private readonly photoPolicies: PhotoPolicyRegistry,
    private readonly revoked: ConsentRevokedRegistry,
    private readonly measurementHandler: MeasurementHandler,
    private readonly measurementRevoked: MeasurementConsentRevokedHandler,
    private readonly albumPolicy: AlbumPhotoPolicy,
    private readonly albumRevoked: AlbumConsentRevokedHandler,
  ) {}

  /**
   * Registro por método (L-27). HIST-ET-025: a operação `measurement` da sincronização e a revogação de (f) `health_diary`.
   * HIST-ET-026: a política da foto de álbum (HIST-ET-023) e a revogação de (c) com apagamento (HIST-ET-010).
   */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    this.sync.register(this.measurementHandler);
    this.revoked.register(this.measurementRevoked);
    this.photoPolicies.register(this.albumPolicy);
    this.revoked.register(this.albumRevoked);
  }
}
