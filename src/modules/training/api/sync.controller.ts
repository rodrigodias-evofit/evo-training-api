import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../../../platform/errors/index.js';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import { SYNC_LIMITS, SyncDispatcher, SyncRateLimiter, checkBatchSize } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { batchTooLargeDetails, syncBatchBodySchema } from './sync.dto.js';

/** Rota 64. O consentimento (a) é conferido por operação em pain-alert.handler.ts: a rota mistura entidades e não leva @HealthRoute. */
@NoHealth()
@Controller('v1')
export class SyncController {
  constructor(
    private readonly dispatcher: SyncDispatcher,
    private readonly limiter: SyncRateLimiter,
  ) {}

  /**
   * O corpo chega cru (`unknown`): o tamanho e a quantidade de operações são conferidos ANTES do Zod, com as respostas 413 e 422 do contrato.
   * Depois vêm o formato (400), o limite de lotes por usuário (429) e as operações, uma transação por operação.
   */
  @Roles('athlete')
  @Post('sync/batch')
  @HttpCode(200)
  async batch(@CurrentActor() actor: Actor, @Body() body: unknown, @Req() req: Request) {
    const declared = Number(req.headers['content-length']);
    const bytes = Number.isFinite(declared) && declared > 0 ? declared : Buffer.byteLength(JSON.stringify(body ?? null));
    const ops = (body as { ops?: unknown } | null)?.ops;
    const problem = Array.isArray(ops) ? checkBatchSize(bytes, ops.length) : bytes > SYNC_LIMITS.maxBodyBytes ? ({ problem: 'too_many_bytes' } as const) : null;
    if (problem?.problem === 'too_many_bytes') throw new AppError('BATCH_TOO_LARGE', 413, [batchTooLargeDetails('bytes')]);
    if (problem?.problem === 'too_many_ops') throw new AppError('BATCH_TOO_LARGE', 413, [batchTooLargeDetails('ops')]);
    if (problem?.problem === 'empty') throw new AppError('VALIDATION_FAILED', 422);

    const parsed = syncBatchBodySchema.parse(body); // ZodError: 400
    const rate = this.limiter.take(actor.userId);
    if (!rate.ok) throw new AppError('RATE_LIMITED', 429, [], rate.retryAfterSec);
    return { results: await this.dispatcher.run(parsed.ops, actor) };
  }
}
