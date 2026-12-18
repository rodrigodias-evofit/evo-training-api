import { Module, type OnModuleInit } from '@nestjs/common';
import { Clock, SystemClock } from '../../platform/clock/index.js';
import { ENV, type Env } from '../../platform/config/index.js';
import { ringFromEnv } from '../../platform/crypto/index.js';
import { JobRegistry, mediaPurgeWorker, SweepRegistry } from '../../platform/queue/index.js';
import { PhotoFileInterceptor, PhotoUploadLimiter, PhotoUploadRateInterceptor } from './api/photo-upload.interceptor.js';
import { PhotosController } from './api/photos.controller.js';
import { PhotoLinkService } from './app/photo-link.service.js';
import { PhotoSweep } from './app/photo-sweep.js';
import { MEDIA_KEYRING, PhotoService } from './app/photo.service.js';
import { PhotoDeletingHooks } from './domain/photo-deleting-hook.js';
import { PhotoPolicyRegistry } from './domain/photo-policy.js';
import { PhotoRepository } from './infra/photo.repository.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { MediaPrivacyParticipant } from './app/privacy.participant.js';

/**
 * Mídia (HIST-ET-023): foto reprocessada, cifrada e aberta só por link assinado. Sem a chave mestra ou o segredo do link, a partida cai.
 * As finalidades (refeição, álbum) registram a política de acesso no `PhotoPolicyRegistry`.
 */
@Module({
  controllers: [PhotosController],
  providers: [
    MediaPrivacyParticipant,
    { provide: Clock, useClass: SystemClock },
    {
      provide: MEDIA_KEYRING,
      inject: [ENV],
      useFactory: (env: Env) => {
        if (!env.PHOTO_LINK_SECRET) throw new Error('PHOTO_LINK_SECRET ausente');
        return ringFromEnv(env);
      },
    },
    PhotoRepository, PhotoService, PhotoLinkService, PhotoPolicyRegistry, PhotoDeletingHooks, PhotoSweep,
    PhotoUploadLimiter, PhotoUploadRateInterceptor, PhotoFileInterceptor,
  ],
  exports: [PhotoService, PhotoPolicyRegistry, PhotoDeletingHooks],
})
export class MediaModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: MediaPrivacyParticipant,
    private readonly jobs: JobRegistry,
    private readonly sweeps: SweepRegistry,
    private readonly photos: PhotoService,
    private readonly sweep: PhotoSweep,
  ) {}

  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    this.jobs.register('media.purge', mediaPurgeWorker({ purge: (id) => this.photos.purgeDeleting(id) }));
    this.sweeps.register('media.photos', () => this.sweep.run().then(() => undefined));
  }
}
