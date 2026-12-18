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
  // HIST-ET-012 (IA): acrescentados no fim. As falhas AI_* de baixo são gravadas em ai_requests.failure_code.
  | 'AI_BUDGET_EXCEEDED'
  | 'AI_USER_LIMIT'
  | 'AI_BAD_REQUEST'
  | 'AI_PROVIDER_AUTH'
  | 'AI_MODERATED'
  | 'AI_PROVIDER_CREDIT'
  | 'AI_NO_PROVIDER'
  | 'AI_TIMEOUT'
  | 'AI_RATE_LIMITED'
  | 'AI_PROVIDER_ERROR'
  | 'AI_INVALID_OUTPUT'
  // HIST-ET-013, 014 e 015 (semana de treino): acrescentados no fim.
  | 'PROFILE_INCOMPLETE'
  | 'WEEK_OVERLAP'
  | 'WEEK_RULE_VIOLATION'
  | 'INJURY_NEEDS_MANUAL_PLAN'
  | 'RESTRICTION_CONFIRM_REQUIRED'
  | 'REVISION_CONFLICT'
  | 'PRECONDITION_REQUIRED'
  | 'WEEK_NOT_EDITABLE'
  | 'WEEK_GENERATING'
  | 'CHANGE_NOT_PENDING'
  | 'WEEK_PENDING_CHANGES'
  | 'WARNING_NOT_CONFIRMED'
  | 'WEEK_OPEN_VERSION_EXISTS'
  | 'WEEK_NOT_PUBLISHED'
  // HIST-ET-017 (PDF da semana) e 018 (sincronização do treino): acrescentados no fim.
  | 'PDF_NOT_READY'
  | 'PDF_QA_FAILED'
  | 'PDF_RENDER_FAILED'
  | 'BATCH_TOO_LARGE'
  // HIST-ET-021 (turmas e WOD)
  | 'WOD_RULE_VIOLATION'
  | 'WOD_NOT_EDITABLE'
  // HIST-ET-023 (foto cifrada e link assinado): contrato do sprint 5.
  | 'FILE_TOO_LARGE'
  | 'FILE_TYPE_INVALID'
  | 'LINK_EXPIRED'
  | 'STORAGE_UNAVAILABLE'
  // HIST-ET-026 (álbum) e 027 (direitos do titular): contrato do sprint 6. EXPORT_TOO_LARGE só aparece em failureCode da exportação.
  | 'COMPARE_INVALID'
  | 'EXPORT_TOO_LARGE'
  // Auditoria final (correções de abuso): teto de fotos, exportação da auditoria em andamento e limite de convites.
  | 'PHOTO_LIMIT_REACHED'
  | 'AUDIT_EXPORT_BUSY'
  | 'INVITE_LIMIT_REACHED'
  | 'INVITE_RESEND_TOO_SOON';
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
