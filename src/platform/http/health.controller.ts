import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../db/prisma.service.js';

@SkipThrottle()
@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('healthz')
  healthz() {
    return { ok: true };
  }

  @Get('readyz')
  async readyz(@Res({ passthrough: true }) res: Response) {
    try {
      await this.prisma.raw.$queryRaw`SELECT 1`;
      return { db: true, queue: null };
    } catch {
      res.status(503); // corpo fixo: nunca devolve o erro do banco
      return { db: false, queue: null };
    }
  }
}
