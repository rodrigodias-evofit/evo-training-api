import { Global, Module } from '@nestjs/common';
import { BossService } from './boss.service.js';
import { JobRegistry } from './job-registry.js';
import { RetentionRegistry, SweepRegistry } from './sweep.registry.js';
import { SweepRunner } from './sweep-runner.js';

@Global()
@Module({
  providers: [JobRegistry, SweepRegistry, RetentionRegistry, SweepRunner, BossService],
  exports: [JobRegistry, SweepRegistry, RetentionRegistry, SweepRunner, BossService],
})
export class QueueModule {}
