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
