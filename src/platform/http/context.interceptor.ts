import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { als, type RequestContext } from '../tenancy/context.js';

/** Roda depois do guard e antes do handler: todo o handler roda dentro de `als.run` com a equipe e o ator. */
@Injectable()
export class ContextInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<{ evoCtx?: RequestContext }>();
    const base = req.evoCtx; // rota @Public(): sem evoCtx, segue sem equipe
    if (!base) return next.handle();
    return new Observable((sub) => als.run(base, () => next.handle().subscribe(sub)));
  }
}
