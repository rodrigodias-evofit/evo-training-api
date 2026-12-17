import { Module } from '@nestjs/common';
import { AthleteCoachController } from './api/athlete-coach.controller.js';

@Module({ controllers: [AthleteCoachController] })
export class AccessModule {}
