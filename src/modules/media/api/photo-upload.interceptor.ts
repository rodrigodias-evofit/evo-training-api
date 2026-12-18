import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';
import { Clock } from '../../../platform/clock/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { PHOTO_LIMITS } from './photo.dto.js';

const WINDOW_MS = 60_000;

/** Envios por usuário por minuto (rota 88). Janela deslizante em memória, por instância da API, como o limite da sincronização. */
@Injectable()
export class PhotoUploadLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;
  constructor(private readonly clock: Clock) {}

  take(userId: string): { ok: true } | { ok: false; retryAfterSec: number } {
    const now = this.clock.now().getTime();
    if (now - this.lastSweep >= WINDOW_MS) {
      this.lastSweep = now;
      for (const [u, t] of this.hits) if (t.every((x) => now - x >= WINDOW_MS)) this.hits.delete(u);
    }
    const live = (this.hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
    if (live.length >= PHOTO_LIMITS.uploadsPerMinute) {
      this.hits.set(userId, live);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((live[0]! + WINDOW_MS - now) / 1000)) };
    }
    live.push(now);
    this.hits.set(userId, live);
    return { ok: true };
  }
}

/** O 11º envio no minuto recebe 429 RATE_LIMITED antes de o corpo ser lido. */
@Injectable()
export class PhotoUploadRateInterceptor implements NestInterceptor {
  constructor(private readonly limiter: PhotoUploadLimiter) {}
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const userId = currentContext()?.actor?.userId;
    if (!userId) throw new AppError('AUTH_REQUIRED', 401);
    const d = this.limiter.take(userId);
    if (!d.ok) throw new AppError('RATE_LIMITED', 429, [], d.retryAfterSec);
    return next.handle();
  }
}

/**
 * Leitura do multipart: um arquivo (`file`), em memória, até 10 MB; poucos campos curtos. O tipo do arquivo nunca vem do cabeçalho do cliente:
 * o reprocessamento confere os bytes. Erro do multer: arquivo grande vira 413 FILE_TOO_LARGE; o resto, 400 VALIDATION_FAILED.
 */
const MulterBase = FileInterceptor('file', {
  limits: { fileSize: PHOTO_LIMITS.maxBytes, files: 1, fields: 5, fieldSize: 64, parts: 8, headerPairs: 50 },
});
@Injectable()
export class PhotoFileInterceptor extends MulterBase {
  override async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await super.intercept(ctx, next);
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (e instanceof HttpException && e.getStatus() === 413) throw new AppError('FILE_TOO_LARGE', 413);
      throw new AppError('VALIDATION_FAILED', 400, [{ path: 'file', code: 'invalid_multipart' }]);
    }
  }
}
