import { AppError } from './app-error.js';

/** Corpo das rotas cujo contrato já existe e cuja implementação vem na etapa 2 da história. Responde 501 no formato único. */
export function notImplemented(...params: unknown[]): never {
  void params; // só marca o uso dos parâmetros; nada deles vai na resposta
  throw new AppError('NOT_IMPLEMENTED', 501);
}
