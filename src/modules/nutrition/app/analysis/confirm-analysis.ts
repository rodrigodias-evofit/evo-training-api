import { Injectable } from '@nestjs/common';
import { Db } from '../../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../../platform/errors/index.js';
import type { Actor } from '../../../../platform/tenancy/index.js';
import { AccessGate } from '../../../access/index.js';
import { AnalysisRepository, type ConfirmWrite } from '../../infra/analysis.repository.js';
import { toMealDto, type MealDto } from '../meals.service.js';
import { toAnalysisDto } from './analysis.mapper.js';

/**
 * Rota 87 (HIST-ET-024), numa transação. (b) e (f) em vigor (revogou ou o texto mudou: a estimativa não vale mais); a refeição é do aluno
 * e não tem lápide (senão 404); a última análise está `ready` (senão 409). Grava na refeição os valores que o aluno confirmou (talvez editados),
 * `source = 'ai'`, `confirmed = true` e revisão + 1; a análise vira `confirmed`. Só o valor confirmado entra no resumo do dia.
 */
@Injectable()
export class ConfirmAnalysis {
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly repo: AnalysisRepository,
  ) {}

  run(actor: Actor, mealId: string, v: Omit<ConfirmWrite, 'description'> & { description?: string }): Promise<MealDto> {
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, 'me', { write: true }, 'meal.analyze'); // `self`, com a linha do aluno travada até o fim da escrita
      await this.gate.assertOwnConsent(actor, 'meal_ai');
      await this.gate.assertOwnConsent(actor, 'health_diary');
      const meal = await this.repo.lockOwnMeal(actor.userId, mealId);
      if (!meal) throw new NotFoundError();
      const latest = await this.repo.lockLatest(mealId);
      if (!latest || latest.status !== 'ready') throw new AppError('CONFLICT', 409);
      const row = await this.repo.confirmMeal(actor.userId, mealId, { kcal: v.kcal, proteinG: v.proteinG, carbsG: v.carbsG, fatG: v.fatG, description: v.description ?? null });
      if (!row) throw new NotFoundError();
      await this.repo.markConfirmed(latest.id);
      const analysis = (await this.repo.latestByMeals(grant, [mealId])).get(mealId);
      return toMealDto(row, analysis ? toAnalysisDto(analysis) : null);
    });
  }
}
