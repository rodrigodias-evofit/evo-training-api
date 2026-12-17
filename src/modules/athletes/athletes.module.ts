import { Module } from '@nestjs/common';
import { AthletesListController } from './api/athletes-list.controller.js';

@Module({ controllers: [AthletesListController] })
export class AthletesModule {}
