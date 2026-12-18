import { Inject, Injectable } from '@nestjs/common';
import { Db } from '../../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../../platform/errors/index.js';
import { FLAG_READER, type FlagReader } from '../../../../platform/features/index.js';
import { BossService } from '../../../../platform/queue/index.js';
import type { Actor } from '../../../../platform/tenancy/index.js';
import { AccessGate } from '../../../access/index.js';
import { AiRequestService } from '../../../ai/index.js';
import { PhotoService } from '../../../media/index.js';
import { AnalysisRepository } from '../../infra/analysis.repository.js';

const isUniqueViolation = (e: unknown): boolean => /23505|unique constraint/i.test(`${(e as Error)?.message ?? ''} ${JSON.stringify((e as { meta?: unknown })?.meta ?? {})}`);

/**
 * Rota 86 (HIST-ET-024). A primeira verificação que falha responde: chave `real_photo_ai` (FEATURE_DISABLED); (b) `meal_ai`; (f) `health_diary`;
 * refeição do aluno (NOT_FOUND); foto `meal` ativa (VALIDATION_FAILED); análise em andamento (CONFLICT). Depois, numa transação curta:
 * anteriores viram `discarded`, reserva e limite (`AiRequestService.begin`), linha `pending` e o trabalho `ai.meal` (entra junto com a linha ou não entra).
 */
@Injectable()
export class RequestAnalysis {
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly repo: AnalysisRepository,
    private readonly aiRequests: AiRequestService,
    private readonly photos: PhotoService,
    private readonly boss: BossService,
    @Inject(FLAG_READER) private readonly flags: FlagReader,
  ) {}

  async run(actor: Actor, mealId: string): Promise<{ aiRequestId: string; analysisId: string }> {
    try {
      return await this.db.transaction(async () => {
        if (!(await this.flags.isEnabled('real_photo_ai'))) throw new AppError('FEATURE_DISABLED', 403);
        await this.gate.forAthlete(actor, 'me', { write: true }, 'meal.analyze'); // trava a linha do aluno: o apagamento da conta espera esta escrita
        await this.gate.assertOwnConsent(actor, 'meal_ai');
        await this.gate.assertOwnConsent(actor, 'health_diary');
        const meal = await this.repo.lockOwnMeal(actor.userId, mealId);
        if (!meal) throw new NotFoundError();
        if (!meal.photoId || !(await this.photos.isOwnedActiveMealPhoto(actor.userId, meal.photoId))) {
          throw new AppError('VALIDATION_FAILED', 422, [{ path: 'photoId', code: meal.photoId ? 'not_meal_photo' : 'missing' }]); // foto de álbum nunca sai
        }
        if (await this.repo.hasPending(mealId)) throw new AppError('CONFLICT', 409);
        await this.repo.discardPrevious(mealId);
        const { aiRequestId } = await this.aiRequests.begin({ kind: 'meal', requestedBy: actor.userId, athleteId: actor.userId });
        const analysisId = await this.repo.insertPending({ mealId, photoId: meal.photoId, aiRequestId });
        await this.boss.enqueue('ai.meal', analysisId);
        return { aiRequestId, analysisId };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('CONFLICT', 409); // outra análise abriu entre a leitura e a gravação (meal_analyses_one_open)
      throw e;
    }
  }
}
