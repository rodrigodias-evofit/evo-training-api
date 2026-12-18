import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerOptions } from '@nestjs/throttler';
import type { ExecutionContext } from '@nestjs/common';
import { sha256 } from '../crypto/hash.js';
import { rateLimitIp } from './client-ip.js';
import { AllExceptionsFilter } from '../errors/all-exceptions.filter.js';
import { HealthController } from './health.controller.js';
import { RequestContextMiddleware } from './request-context.middleware.js';
import { SafeInputPipe } from './safe-input.pipe.js';

type Req = { path?: string; ip?: string; headers: Record<string, string | string[] | undefined> };
const reqOf = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>();
// O roteador aceita maiúsculas no caminho, então a comparação também aceita.
const isAuthRoute = (ctx: ExecutionContext) => (reqOf(ctx).path ?? '').toLowerCase().startsWith('/v1/auth/');
const bearer = (ctx: ExecutionContext): string | null => {
  const h = reqOf(ctx).headers.authorization;
  return typeof h === 'string' && h.startsWith('Bearer ') && h.length > 7 ? h.slice(7).trim() : null;
};
// A chave junta todas as rotas: o limite vale para o conjunto, não por rota.
const generateKey = (_ctx: ExecutionContext, tracker: string, name: string) => `${name}:${tracker}`;

/** Limites (L-82): /v1/auth/*: 30 por min por IP. Com token: 120 por min por token e 1200 por min por IP. Sem token: 120 por min por IP. */
export const THROTTLERS: ThrottlerOptions[] = [
  { name: 'auth', ttl: 60_000, limit: 30, skipIf: (c: ExecutionContext) => !isAuthRoute(c), getTracker: (r) => rateLimitIp(r as Req), generateKey },
  {
    // Com e sem token são duas contagens. Numa só, os pedidos com token de um IP compartilhado (o Wi-Fi do box) esgotavam
    // os 120 sem token e travavam o link de foto (rota 90, sem `Authorization`). Achado do teste real do S5 (L-127).
    name: 'ip', ttl: 60_000, limit: (c: ExecutionContext) => (bearer(c) ? 1200 : 120),
    skipIf: isAuthRoute, getTracker: (r) => rateLimitIp(r as Req),
    generateKey: (c: ExecutionContext, tracker: string, name: string) => `${name}:${bearer(c) ? 'com-token' : 'sem-token'}:${tracker}`,
  },
  {
    name: 'token', ttl: 60_000, limit: 120, skipIf: (c: ExecutionContext) => isAuthRoute(c) || !bearer(c),
    getTracker: (_r, c) => sha256(bearer(c) ?? '').toString('hex'), // a chave é o hash, nunca o token
    generateKey,
  },
];

@Module({
  imports: [ThrottlerModule.forRoot(THROTTLERS)],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_PIPE, useClass: SafeInputPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class HttpModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('*path');
  }
}
