import type { AiResult } from './ai-gateway.js';

/** Esqueleto: a HIST-ET-024 (refeição) e a HIST-ET-026 (gordura corporal) o completam. */
export function notImplementedAi<T>(): AiResult<T> {
  return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['NOT_IMPLEMENTED'] } };
}
