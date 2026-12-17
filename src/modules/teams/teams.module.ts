import { Module } from '@nestjs/common';
import { TeamRepository } from './infra/team.repository.js';

@Module({ providers: [TeamRepository], exports: [TeamRepository] })
export class TeamsModule {}
