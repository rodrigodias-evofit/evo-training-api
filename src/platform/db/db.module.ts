import { Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/config.schema.js';
import { Db } from './db.js';
import { GateService } from './gate.js';
import { PrismaService } from './prisma.service.js';
import { SessionLocks } from './session-lock.js';
import { SideTransaction } from './side-transaction.js';

@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [ENV],
      useFactory: (env: Env) => new PrismaService(env.DATABASE_URL, env.DB_POOL_MAX, env.OPS_DATABASE_URL),
    },
    Db,
    GateService,
    SideTransaction,
    SessionLocks,
  ],
  exports: [PrismaService, Db, GateService, SideTransaction, SessionLocks],
})
export class DbModule implements OnApplicationShutdown {
  onApplicationShutdown() {
    /* PrismaService fecha as conexões em onModuleDestroy */
  }
}
