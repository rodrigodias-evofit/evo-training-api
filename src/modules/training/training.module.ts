import { Module, type OnModuleInit } from '@nestjs/common';
import { AccessModule, ConsentRevokedRegistry } from '../access/index.js';
import { AthletesModule } from '../athletes/index.js';
import { WeeksModule } from '../weeks/index.js';
import { OfflinePackController } from './api/offline-pack.controller.js';
import { PainAlertsController } from './api/pain-alerts.controller.js';
import { SessionsController } from './api/sessions.controller.js';
import { SyncController } from './api/sync.controller.js';
import { GetSession } from './app/get-session.js';
import { ListPainAlerts } from './app/list-pain-alerts.js';
import { ListSessions } from './app/list-sessions.js';
import { MarkPainSeen } from './app/mark-pain-seen.js';
import { OfflinePackBuilder } from './app/offline-pack.js';
import { PackWeekSource } from './app/pack-week-source.js';
import { PainAlertHandler } from './app/pain-alert.handler.js';
import { PainConsentRevokedHandler } from './app/pain-consent-revoked.handler.js';
import { SessionAccess } from './app/session-access.js';
import { SessionHandler } from './app/session.handler.js';
import { SetHandler } from './app/set.handler.js';
import { TrainingRepository } from './infra/training.repository.js';
import { SyncRegistry } from '../../platform/sync/index.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { TrainingPrivacyParticipant } from './app/privacy.participant.js';

@Module({
  imports: [AccessModule, AthletesModule, WeeksModule],
  controllers: [SyncController, OfflinePackController, SessionsController, PainAlertsController],
  providers: [
    TrainingPrivacyParticipant,
    TrainingRepository, SessionAccess, SessionHandler, SetHandler, PainAlertHandler, PainConsentRevokedHandler,
    PackWeekSource, OfflinePackBuilder, ListSessions, GetSession, ListPainAlerts, MarkPainSeen,
  ],
})
export class TrainingModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: TrainingPrivacyParticipant,
    private readonly sync: SyncRegistry,
    private readonly revoked: ConsentRevokedRegistry,
    private readonly session: SessionHandler,
    private readonly set: SetHandler,
    private readonly pain: PainAlertHandler,
    private readonly painRevoked: PainConsentRevokedHandler,
  ) {}

  /** Registro por método (L-27): as três entidades do treino e o tratador da revogação de `health`. */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    for (const h of [this.session, this.set, this.pain]) this.sync.register(h);
    this.revoked.register(this.painRevoked);
  }
}
