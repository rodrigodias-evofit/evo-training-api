import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { IdentityModule } from '../identity/index.js';
import { TeamController } from './api/team.controller.js';
import { TeamsService } from './app/teams.service.js';
import { TeamRepository } from './infra/team.repository.js';

@Module({
  imports: [AuditModule, IdentityModule],
  controllers: [TeamController],
  providers: [TeamRepository, TeamsService],
  exports: [TeamRepository, TeamsService],
})
export class TeamsModule {}
