import { Module } from '@nestjs/common';
import { featureModules } from './modules.js';
import { ConfigModule } from './platform/config/index.js';
import { CryptoModule } from './platform/crypto/index.js';
import { DbModule } from './platform/db/index.js';
import { EventsModule } from './platform/events/index.js';
import { HttpModule } from './platform/http/index.js';
import { LoggingModule } from './platform/logging/index.js';
import { MailModule } from './platform/mail/index.js';
import { QueueModule } from './platform/queue/index.js';
import { StorageModule } from './platform/storage/index.js';
import { SyncModule } from './platform/sync/index.js';

@Module({ imports: [ConfigModule, CryptoModule, LoggingModule, DbModule, EventsModule, MailModule, QueueModule, StorageModule, SyncModule, HttpModule, ...featureModules] })
export class AppModule {}
