import { CallHandler, ExecutionContext, Injectable, NestInterceptor, UseInterceptors, applyDecorators } from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { Db } from '../db/db.js';
import { IdempotencyInterceptor } from './idempotency.interceptor.js';

/** Igual ao interceptor de idempotência, mas o cabeçalho `Idempotency-Key` é opcional: sem ele a rota roda normalmente; com ele (UUID) vale a regra de sempre. */
@Injectable()
export class OptionalIdempotencyInterceptor implements NestInterceptor {
  private readonly inner: IdempotencyInterceptor;

  constructor(db: Db) {
    this.inner = new IdempotencyInterceptor(db);
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const raw = ctx.switchToHttp().getRequest<Request>().headers['idempotency-key'];
    return raw === undefined ? next.handle() : this.inner.intercept(ctx, next);
  }
}

/** Para rotas em que a chave é opcional (rotas 51 e 54). */
export const IdempotentOptional = () => applyDecorators(UseInterceptors(OptionalIdempotencyInterceptor));
