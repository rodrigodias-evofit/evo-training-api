import { CanActivate, ExecutionContext, Inject, Injectable, mixin, type Type } from '@nestjs/common';
import type { Request } from 'express';
import { Clock } from '../clock/index.js';
import { ENV, type Env } from '../config/index.js';
import { Db } from '../db/index.js';
import { AppError } from '../errors/app-error.js';
import { NotFoundError } from '../errors/http-errors.js';
import { ACTOR_LOADER, type ActorLoader } from '../ports/identity.port.js';
import { currentContext, type RequestContext } from '../tenancy/context.js';
import { verifyLink, type LinkPurpose } from './signed-link.js';

/** O que a rota tira do pedido para conferir o link. `null` quando falta algo ou algo está fora do formato (a guarda responde 404). */
export interface SignedLinkClaims {
  tenantId: string;
  userId: string;
  parts: string[];
  exp: number;
  sig: string;
}
export interface SignedLinkOptions {
  parse(req: Request): SignedLinkClaims | null;
  /** Nome da variável de ambiente com o segredo. */
  secret: keyof Env;
  /** Finalidade do link: escolhe a chave derivada do segredo (linkKey). */
  purpose: LinkPurpose;
}
export type SignedLinkRequest = Request & { evoCtx?: RequestContext; signedLink?: { tenantId: string; userId: string } };

/**
 * Fábrica da guarda do link assinado (rota `@Public()`, sem `Authorization`). Em ordem:
 * 1. formato do pedido (`parse`); 2. assinatura (404 se não confere); 3. validade (410 só com assinatura válida);
 * 4. usuário ativo da equipe do link (`ACTOR_LOADER`; senão 404).
 * Depois grava `req.signedLink` e o contexto (`req.evoCtx`, com equipe e ator): o ContextInterceptor roda o manipulador dentro dele,
 * e o `Db.transaction` acha a equipe. Este arquivo está em platform e por isso pode abrir o contexto de equipe (BR-7 só limita src/modules).
 * A checagem de acesso ao dado fica com o manipulador, que a repete a cada abertura.
 */
export function SignedLinkGuard(opts: SignedLinkOptions): Type<CanActivate> {
  @Injectable()
  class Guard implements CanActivate {
    constructor(
      @Inject(ENV) private readonly env: Env,
      private readonly db: Db,
      private readonly clock: Clock,
      @Inject(ACTOR_LOADER) private readonly actors: ActorLoader,
    ) {}

    async canActivate(ctx: ExecutionContext): Promise<boolean> {
      const req = ctx.switchToHttp().getRequest<SignedLinkRequest>();
      const claims = opts.parse(req);
      const secret = this.env[opts.secret];
      if (!claims || typeof secret !== 'string' || secret.length === 0) throw new NotFoundError();
      const nowSec = Math.floor(this.clock.now().getTime() / 1000);
      const v = verifyLink(secret, opts.purpose, claims.parts, claims.exp, claims.sig, nowSec);
      if (v === 'invalid') throw new NotFoundError();
      if (v === 'expired') throw new AppError('LINK_EXPIRED', 410);
      const base: RequestContext = { requestId: currentContext()?.requestId ?? '', tenantId: claims.tenantId, inTx: false };
      const actor = await this.db.asTenant(claims.tenantId, () => this.db.transaction(() => this.actors.load(claims.userId)));
      if (!actor) throw new NotFoundError();
      req.signedLink = { tenantId: claims.tenantId, userId: claims.userId };
      req.evoCtx = { ...base, actor, http: { method: req.method, route: `${req.baseUrl ?? ''}${req.route?.path ?? ''}`.slice(0, 120) } };
      return true;
    }
  }
  return mixin(Guard);
}
