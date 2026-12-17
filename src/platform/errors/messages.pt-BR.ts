import type { ErrorCode } from './app-error.js';

export const messages: Record<ErrorCode, string> = {
  AUTH_REQUIRED: 'Entre na sua conta para continuar.',
  AUTH_SESSION_REVOKED: 'Sua sessão foi encerrada. Entre de novo.',
  FORBIDDEN: 'Você não tem permissão para fazer isto.',
  NOT_FOUND: 'Não encontramos o que você procura.',
  VALIDATION_FAILED: 'Alguns dados estão inválidos. Confira os campos.',
  RATE_LIMITED: 'Muitas tentativas. Tente de novo em instantes.',
  CLIENT_TOO_OLD: 'Atualize o aplicativo para continuar.',
  IDEMPOTENCY_KEY_REUSED: 'Esta chave já foi usada com outro pedido.',
  IDEMPOTENCY_IN_PROGRESS: 'Este pedido já está em andamento.',
  INTERNAL: 'Algo deu errado. Tente de novo.',
};
