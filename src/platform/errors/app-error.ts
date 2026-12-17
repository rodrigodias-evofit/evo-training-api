export type ErrorCode =
  | 'AUTH_REQUIRED'
  | 'AUTH_SESSION_REVOKED'
  | 'AUTH_INVALID_CREDENTIALS'
  | 'PASSWORD_INVALID'
  | 'PASSWORD_WEAK'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'RATE_LIMITED'
  | 'CLIENT_TOO_OLD'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'IDEMPOTENCY_IN_PROGRESS'
  | 'INTERNAL';
// as histórias seguintes acrescentam códigos a esta união e a messages.pt-BR.ts

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    readonly details: unknown[] = [],
    readonly retryAfterSec: number | null = null,
  ) {
    super(code);
  }
}
