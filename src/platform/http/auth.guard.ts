import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { parseToken } from '../crypto/token.js';
import { AppError } from '../errors/app-error.js';
import { als, currentContext, type Actor, type RequestContext } from '../tenancy/context.js';
import { PUBLIC_KEY, ROLES_KEY, type Role } from './decorators.js';
import { bearerOf, SessionLookup } from './session-lookup.js';

/** Porta para gravar `authz.denied`. O módulo de identidade liga ao AuditService (platform não importa módulo: BR-4). */
export interface AuthzDeniedRecorder {
  recordDenied(input: { rule: string; method: string; route: string }): Promise<void>;
}
export const AUTHZ_DENIED_RECORDER = Symbol('AUTHZ_DENIED_RECORDER');

type EvoRequest = Request & { evoCtx?: RequestContext };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionLookup,
    @Inject(AUTHZ_DENIED_RECORDER) private readonly denied: AuthzDeniedRecorder,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest<EvoRequest>();
    const raw = bearerOf(req);
    const parsed = raw ? parseToken(raw) : null;
    if (!parsed) throw new AppError('AUTH_REQUIRED', 401);

    // A mesma consulta que o limitador já fez neste pedido (SessionLookup guarda o resultado por pedido).
    const row = await this.sessions.find(req);
    if (!row) throw new AppError('AUTH_REQUIRED', 401);
    if (row.revoked_at) throw new AppError('AUTH_SESSION_REVOKED', 401);

    const actor: Actor = {
      userId: row.user_id,
      sessionId: row.session_id,
      roles: { admin: row.is_admin, coach: row.is_coach, athlete: row.is_athlete },
    };
    // Guardado na requisição: o ContextInterceptor abre o contexto (o guard não usa enterWith).
    const evoCtx: RequestContext = {
      requestId: currentContext()?.requestId ?? '',
      tenantId: parsed.tenantId,
      actor,
      inTx: false,
      http: { method: req.method, route: `${req.baseUrl ?? ''}${req.route?.path ?? ''}`.slice(0, 120) },
    };
    req.evoCtx = evoCtx;

    const needed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (needed?.length && !needed.some((r) => actor.roles[r])) {
      const route = `${req.baseUrl ?? ''}${req.route?.path ?? ''}`.slice(0, 120);
      await als.run(evoCtx, () => this.denied.recordDenied({ rule: 'roles', method: req.method, route }));
      throw new AppError('FORBIDDEN', 403);
    }
    return true;
  }
}
