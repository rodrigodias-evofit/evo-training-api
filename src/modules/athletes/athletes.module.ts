import { Module, type OnModuleInit } from '@nestjs/common';
import { AccessModule, ConsentRevokedRegistry } from '../access/index.js';
import { CatalogModule } from '../catalog/index.js';
import { AthletesListController } from './api/athletes-list.controller.js';
import { InjuriesController } from './api/injuries.controller.js';
import { MarksController } from './api/marks.controller.js';
import { PreferencesController } from './api/preferences.controller.js';
import { ProfileController } from './api/profile.controller.js';
import { AthletesService } from './app/athletes.service.js';
import { InjuryConsentRevokedHandler } from './app/injury-consent-revoked.handler.js';
import { InjuryService } from './app/injury.service.js';
import { MarksService } from './app/marks.service.js';
import { ProfileService } from './app/profile.service.js';
import { AthletesListRepository } from './infra/athletes-list.repository.js';
import { InjuryRepository } from './infra/injury.repository.js';
import { MarksRepository } from './infra/marks.repository.js';
import { ProfileRepository } from './infra/profile.repository.js';
import { InviteAcceptedBus } from '../../platform/events/index.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { AthletesPrivacyParticipant } from './app/privacy.participant.js';

@Module({
  imports: [AccessModule, CatalogModule],
  controllers: [AthletesListController, ProfileController, MarksController, InjuriesController, PreferencesController],
  providers: [
    AthletesPrivacyParticipant,
    AthletesListRepository, AthletesService, ProfileRepository, MarksRepository, InjuryRepository,
    ProfileService, MarksService, InjuryService, InjuryConsentRevokedHandler,
  ],
  exports: [ProfileService, MarksService, InjuryService],
})
export class AthletesModule implements OnModuleInit {
  constructor(
    private readonly invites: InviteAcceptedBus,
    private readonly profiles: ProfileService,
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: AthletesPrivacyParticipant,
    private readonly revoked: ConsentRevokedRegistry,
    private readonly injuryHandler: InjuryConsentRevokedHandler,
  ) {}

  /** O módulo `access` não importa `athletes`: quem tem dado de aluno registra o próprio tratador (decisão L-43). */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    this.revoked.register(this.injuryHandler);
    this.invites.register({
      handle: async ({ isAthlete, userId, equipment }) => {
        if (isAthlete && equipment?.length) await this.profiles.saveEquipment(userId, equipment);
      },
    });
  }
}
