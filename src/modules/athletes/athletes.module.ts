import { Module } from '@nestjs/common';
import { AthletesListController } from './api/athletes-list.controller.js';
import { InjuriesController } from './api/injuries.controller.js';
import { MarksController } from './api/marks.controller.js';
import { PreferencesController } from './api/preferences.controller.js';
import { ProfileController } from './api/profile.controller.js';

@Module({ controllers: [AthletesListController, ProfileController, MarksController, InjuriesController, PreferencesController] })
export class AthletesModule {}
