import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AthleteCoachController } from './api/athlete-coach.controller.js';
import { ConsentController } from './api/consent.controller.js';
import { AccessGate } from './app/access-gate.js';
import { ConsentRevokedRegistry } from './app/consent-revoked.registry.js';
import { ConsentService } from './app/consent.service.js';
import { AccessService } from './app/access.service.js';
import { LinkOnInviteAccepted } from './app/link-on-invite.js';
import { LinkService } from './app/link.service.js';
import { AthleteLinkRepository } from './infra/athlete-link.repository.js';
import { ConsentRepository } from './infra/consent.repository.js';

@Module({
  imports: [AuditModule],
  controllers: [AthleteCoachController, ConsentController],
  providers: [AthleteLinkRepository, ConsentRepository, ConsentRevokedRegistry, ConsentService, AccessGate, AccessService, LinkService, LinkOnInviteAccepted],
  exports: [AccessGate, AccessService, ConsentService, ConsentRevokedRegistry],
})
export class AccessModule {}
