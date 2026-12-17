import { Global, Module } from '@nestjs/common';
import { FLAG_READER } from '../../platform/features/index.js';
import { AuditModule } from '../audit/index.js';
import { FeaturesController } from './api/features.controller.js';
import { FeaturesService } from './app/features.service.js';
import { FeatureFlagRepository } from './infra/feature-flag.repository.js';

@Global()
@Module({
  imports: [AuditModule],
  controllers: [FeaturesController],
  providers: [FeatureFlagRepository, FeaturesService, { provide: FLAG_READER, useExisting: FeaturesService }],
  exports: [FLAG_READER, FeaturesService],
})
export class FeaturesModule {}
