/** Falhas estáveis da IA. Entram em `ai_requests.failure_code` e na união `ErrorCode`, para a tela mapear a mensagem. */
export const AI_FAILURE_CODES = [
  'AI_BAD_REQUEST',
  'AI_PROVIDER_AUTH',
  'AI_MODERATED',
  'AI_PROVIDER_CREDIT',
  'AI_NO_PROVIDER',
  'AI_TIMEOUT',
  'AI_RATE_LIMITED',
  'AI_PROVIDER_ERROR',
  'AI_INVALID_OUTPUT',
] as const;
export type AiFailureCode = (typeof AI_FAILURE_CODES)[number];

export const isAiFailureCode = (v: unknown): v is AiFailureCode => typeof v === 'string' && (AI_FAILURE_CODES as readonly string[]).includes(v);

/** Falhas em que repetir a chamada não ajuda ou duplicaria custo: devolvem direto, sem segunda tentativa. */
export const NO_RETRY_FAILURES: readonly AiFailureCode[] = ['AI_BAD_REQUEST', 'AI_PROVIDER_AUTH', 'AI_MODERATED', 'AI_PROVIDER_CREDIT', 'AI_NO_PROVIDER', 'AI_TIMEOUT'];
