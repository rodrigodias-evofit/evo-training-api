import { Module } from '@nestjs/common';
import { FeaturesController } from './api/features.controller.js';

@Module({ controllers: [FeaturesController] })
export class FeaturesModule {}
