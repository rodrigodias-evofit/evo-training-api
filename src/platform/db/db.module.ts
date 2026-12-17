import { Global, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/config.schema.js';
import { Db } from './db.js';
import { PrismaService } from './prisma.service.js';

@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [ENV],
      useFactory: (env: Env) => new PrismaService(env.DATABASE_URL, 10, env.OPS_DATABASE_URL),
    },
    Db,
  ],
  exports: [PrismaService, Db],
})
export class DbModule implements OnApplicationShutdown {
  onApplicationShutdown() {
    /* PrismaService fecha as conexões em onModuleDestroy */
  }
}
