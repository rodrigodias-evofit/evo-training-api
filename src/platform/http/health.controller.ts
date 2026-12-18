import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../db/prisma.service.js';
import { Public } from './decorators.js';
import { NoHealth } from './health-route.js';
import { ReadyCache } from './ready-cache.js';

@Public()
@NoHealth()
@SkipThrottle({ auth: true, ip: true, token: true })
@Controller()
export class HealthController {
  /** /readyz é público e sem limite: o resultado do banco fica guardado por READY_CACHE_MS (uma consulta por janela, por instância). */
  private readonly ready: ReadyCache;

  constructor(private readonly prisma: PrismaService) {
    this.ready = new ReadyCache(async () => {
      await this.prisma.raw.$queryRaw`SELECT 1`;
      return true;
    });
  }

  @Get('healthz')
  healthz() {
    return { ok: true };
  }

  @Get('readyz')
  async readyz(@Res({ passthrough: true }) res: Response) {
    if (await this.ready.get()) return { db: true, queue: null };
    res.status(503); // corpo fixo: nunca devolve o erro do banco
    return { db: false, queue: null };
  }
}
