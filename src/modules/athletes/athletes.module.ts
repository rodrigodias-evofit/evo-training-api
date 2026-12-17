import { Module } from '@nestjs/common';
import { AccessModule } from '../access/index.js';
import { AthletesListController } from './api/athletes-list.controller.js';
import { InjuriesController } from './api/injuries.controller.js';
import { MarksController } from './api/marks.controller.js';
import { PreferencesController } from './api/preferences.controller.js';
import { ProfileController } from './api/profile.controller.js';
import { AthletesService } from './app/athletes.service.js';
import { AthletesListRepository } from './infra/athletes-list.repository.js';

@Module({
  imports: [AccessModule],
  controllers: [AthletesListController, ProfileController, MarksController, InjuriesController, PreferencesController],
  providers: [AthletesListRepository, AthletesService],
})
export class AthletesModule {}
