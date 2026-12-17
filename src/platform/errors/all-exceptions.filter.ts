import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { currentContext } from '../tenancy/context.js';
import { AppError, type ErrorCode } from './app-error.js';
import { messages } from './messages.pt-BR.js';

const byStatus = (status: number): ErrorCode => {
  switch (status) {
    case 400:
    case 413:
    case 415:
    case 422:
      return 'VALIDATION_FAILED';
    case 401:
      return 'AUTH_REQUIRED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'INTERNAL';
  }
};

/** Formato único de erro. Nunca stack, SQL nem dado de saúde. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Erro');

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request & { id?: string }>();
    const requestId = currentContext()?.requestId ?? String(req.id ?? '');

    let code: ErrorCode = 'INTERNAL';
    let status = 500;
    let details: unknown[] = [];
    let retry: number | null = null;

    if (exception instanceof AppError) {
      ({ code, status, details, retryAfterSec: retry } = exception);
    } else if (exception instanceof ZodError || (exception as { name?: string })?.name === 'ZodValidationException') {
      code = 'VALIDATION_FAILED';
      status = 400;
      const z = exception instanceof ZodError ? exception : (exception as { getZodError?: () => unknown }).getZodError?.();
      if (z instanceof ZodError) details = z.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = byStatus(status);
      if (status === 429) retry = Number(res.getHeader('Retry-After')) || 60;
    } else {
      // Erro do Prisma ou desconhecido: só o código, sem valores.
      const errCode = (exception as { code?: unknown })?.code;
      // Campos estruturados (requestId e errorCode fazem parte da lista fechada do registro), sem a mensagem do erro.
      this.log.error({ msg: 'INTERNAL', requestId, errorCode: typeof errCode === 'string' ? errCode : 'n/a' });
    }

    // Só erro desconhecido vira INTERNAL; o AppError de 5xx (MAIL_FAILED 502, NOT_IMPLEMENTED 501) já tem código e mensagem fixos.
    if (status >= 500 && !(exception instanceof AppError)) code = 'INTERNAL';
    if (retry !== null) res.setHeader('Retry-After', String(retry));
    res.status(status).json({ error: { code, message: messages[code], details, requestId, retryAfterSec: retry } });
  }
}
