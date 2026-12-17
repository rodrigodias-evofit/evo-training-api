import { notImplemented } from '../../../platform/errors/index.js';
import type { MealAiRequest } from '../contracts/meal.js';

/** Esqueleto. A HIST-ET-024 o completa: análise de refeição por imagem, com reserva e limite por usuário (`kind: 'meal'`). */
export function analyzeMeal(req: MealAiRequest): never {
  return notImplemented(req); // não implementado
}
