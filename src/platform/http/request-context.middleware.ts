import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { als } from '../tenancy/context.js';

/** Abre o contexto da requisição com um ID novo. O ID também volta no cabeçalho X-Request-Id. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(_req: Request, res: Response, next: NextFunction) {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    als.run({ requestId, inTx: false }, () => next());
  }
}
