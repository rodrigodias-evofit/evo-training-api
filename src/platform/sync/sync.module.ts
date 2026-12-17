import { Global, Module } from '@nestjs/common';
import { Clock, SystemClock } from '../clock/index.js';
import { SyncDispatcher } from './sync-dispatcher.js';
import { SyncRateLimiter } from './sync-rate-limiter.js';
import { OfflinePackRegistry, SyncRegistry } from './sync-registry.js';

/** Global: cada módulo de negócio injeta `SyncRegistry` e `OfflinePackRegistry` e se registra no `onModuleInit`. */
@Global()
@Module({
  providers: [{ provide: Clock, useClass: SystemClock }, SyncRegistry, OfflinePackRegistry, SyncDispatcher, SyncRateLimiter],
  exports: [SyncRegistry, OfflinePackRegistry, SyncDispatcher, SyncRateLimiter],
})
export class SyncModule {}
