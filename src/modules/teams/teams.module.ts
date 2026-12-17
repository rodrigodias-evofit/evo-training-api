import { Module } from '@nestjs/common';
import { TeamController } from './api/team.controller.js';
import { TeamRepository } from './infra/team.repository.js';

@Module({ controllers: [TeamController], providers: [TeamRepository], exports: [TeamRepository] })
export class TeamsModule {}
