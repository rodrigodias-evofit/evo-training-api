import { Module } from '@nestjs/common';
import { AthleteCoachController } from './api/athlete-coach.controller.js';
import { ConsentController } from './api/consent.controller.js';

@Module({ controllers: [AthleteCoachController, ConsentController] })
export class AccessModule {}
