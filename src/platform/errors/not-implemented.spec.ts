import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AppError } from './app-error.js';
import { AllExceptionsFilter } from './all-exceptions.filter.js';
import { notImplemented } from './not-implemented.js';

function run(error: unknown) {
  let status = 0;
  let body: { error: Record<string, unknown> } | undefined;
  const res = { status: (s: number) => ((status = s), res), json: (b: typeof body) => (body = b), setHeader: () => undefined, getHeader: () => undefined };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ id: 'req-1' }) }) } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(error, host);
  return { status, error: body!.error };
}

describe('erros 5xx no formato único', () => {
  it('notImplemented responde 501 NOT_IMPLEMENTED com mensagem fixa', () => {
    expect(() => notImplemented()).toThrow(AppError);
    const r = run(new AppError('NOT_IMPLEMENTED', 501));
    expect(r.status).toBe(501);
    expect(r.error).toMatchObject({ code: 'NOT_IMPLEMENTED', message: 'Esta função ainda não está disponível.', details: [], retryAfterSec: null });
  });
  it('MAIL_FAILED 502 mantém o código; erro desconhecido continua INTERNAL 500 sem vazar a causa', () => {
    expect(run(new AppError('MAIL_FAILED', 502)).error.code).toBe('MAIL_FAILED');
    const r = run(new Error('segredo no texto'));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.error)).not.toContain('segredo');
    expect(r.error.code).toBe('INTERNAL');
  });
});
