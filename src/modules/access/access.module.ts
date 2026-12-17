import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AthleteCoachController } from './api/athlete-coach.controller.js';
import { ConsentController } from './api/consent.controller.js';
import { AccessGate } from './app/access-gate.js';
import { AccessService } from './app/access.service.js';
import { LinkOnInviteAccepted } from './app/link-on-invite.js';
import { LinkService } from './app/link.service.js';
import { AthleteLinkRepository } from './infra/athlete-link.repository.js';

@Module({
  imports: [AuditModule],
  controllers: [AthleteCoachController, ConsentController],
  providers: [AthleteLinkRepository, AccessGate, AccessService, LinkService, LinkOnInviteAccepted],
  exports: [AccessGate, AccessService],
})
export class AccessModule {}
