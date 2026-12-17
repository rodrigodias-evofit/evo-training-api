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
  | 'TOKEN_INVALID'
  | 'AGE_UNDER_18'
  | 'EMAIL_IN_USE'
  | 'MAIL_FAILED'
  | 'LAST_ADMIN'
  | 'ROLE_INVALID'
  | 'THEME_LOW_CONTRAST'
  | 'CONFLICT'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL'
  // HIST-ET-009 (catálogo), 010 (autorizações) e 011 (ficha do aluno): acrescentados no fim.
  | 'EXERCISE_NAME_TAKEN'
  | 'EXERCISE_READONLY'
  | 'VIDEO_QUERY_INVALID'
  | 'SUBSTITUTE_INVALID'
  | 'CONSENT_REQUIRED'
  | 'CONSENT_TEXT_STALE'
  | 'FEATURE_DISABLED'
  | 'CONSENT_TRANSITION_INVALID'
  | 'MARK_EXERCISE_INVALID'
  | 'MARK_CONFIRM_REQUIRED'
  // HIST-ET-021 (turmas e WOD)
  | 'WOD_RULE_VIOLATION'
  | 'WOD_NOT_EDITABLE';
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
