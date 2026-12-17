import { Global, Module } from '@nestjs/common';
import { BossService } from './boss.service.js';
import { JobRegistry } from './job-registry.js';
import { SweepRegistry } from './sweep.registry.js';
import { SweepRunner } from './sweep-runner.js';

@Global()
@Module({
  providers: [JobRegistry, SweepRegistry, SweepRunner, BossService],
  exports: [JobRegistry, SweepRegistry, SweepRunner, BossService],
})
export class QueueModule {}
