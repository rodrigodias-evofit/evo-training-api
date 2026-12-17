import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { parseToken } from '../crypto/token.js';
import { Db } from '../db/db.js';
import { AppError } from '../errors/app-error.js';
import { als, currentContext, type Actor, type RequestContext } from '../tenancy/context.js';
import { PUBLIC_KEY, ROLES_KEY, type Role } from './decorators.js';

/** Porta para gravar `authz.denied`. O módulo de identidade liga ao AuditService (platform não importa módulo: BR-4). */
export interface AuthzDeniedRecorder {
  recordDenied(input: { rule: string; method: string; route: string }): Promise<void>;
}
export const AUTHZ_DENIED_RECORDER = Symbol('AUTHZ_DENIED_RECORDER');

interface SessionRow {
  session_id: string;
  user_id: string;
  client: string;
  revoked_at: Date | null;
  is_admin: boolean;
  is_coach: boolean;
  is_athlete: boolean;
}

type EvoRequest = Request & { evoCtx?: RequestContext };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: Db,
    @Inject(AUTHZ_DENIED_RECORDER) private readonly denied: AuthzDeniedRecorder,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest<EvoRequest>();
    const header = req.headers.authorization;
    const raw = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const parsed = raw ? parseToken(raw) : null;
    if (!parsed) throw new AppError('AUTH_REQUIRED', 401);

    // Uma consulta, sem cache: a revogação vale já na requisição seguinte.
    const row = await this.db.asTenant(parsed.tenantId, () =>
      this.db.transaction(async () => {
        const rows = await this.db.client().$queryRaw<SessionRow[]>`
          SELECT s.id AS session_id, s.user_id, s.client, s.revoked_at, u.is_admin, u.is_coach, u.is_athlete
          FROM sessions s JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
          WHERE s.tenant_id = ${parsed.tenantId}::uuid AND s.token_hash = ${parsed.hash} AND s.expires_at > now()
            AND s.last_used_at > now() - interval '30 days' AND u.status = 'active'`;
        const found = rows[0];
        if (found && !found.revoked_at) {
          await this.db.client().$executeRaw`
            UPDATE sessions SET last_used_at = now()
            WHERE id = ${found.session_id}::uuid AND last_used_at < now() - interval '5 minutes'`;
        }
        return found;
      }),
    );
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
