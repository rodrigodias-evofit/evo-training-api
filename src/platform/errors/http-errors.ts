import { AppError } from './app-error.js';

/** Objeto inexistente, de outra equipe ou fora do tipo esperado: sempre 404, com o mesmo corpo. */
export class NotFoundError extends AppError {
  constructor() {
    super('NOT_FOUND', 404);
  }
}
export class ForbiddenError extends AppError {
  constructor() {
    super('FORBIDDEN', 403);
  }
}
/** Falta a autorização do aluno na versão vigente do texto. O corpo traz só os tipos que faltam, nunca dado de saúde. */
export class ConsentRequiredError extends AppError {
  constructor(kinds: readonly string[]) {
    super('CONSENT_REQUIRED', 403, [{ kinds: [...kinds] }]);
  }
}
