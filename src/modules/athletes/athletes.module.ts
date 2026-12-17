import { Module } from '@nestjs/common';
import { AccessModule } from '../access/index.js';
import { AthletesListController } from './api/athletes-list.controller.js';
import { AthletesService } from './app/athletes.service.js';
import { AthletesListRepository } from './infra/athletes-list.repository.js';

@Module({ imports: [AccessModule], controllers: [AthletesListController], providers: [AthletesListRepository, AthletesService] })
export class AthletesModule {}
