import { Module, type OnModuleInit } from '@nestjs/common';
import { SyncRegistry } from '../../platform/sync/index.js';
import { AccessModule, ConsentRevokedRegistry } from '../access/index.js';
import { MediaModule, PhotoPolicyRegistry } from '../media/index.js';
import { AnalysisController } from './api/analysis.controller.js';
import { MealsController } from './api/meals.controller.js';
import { MealConsentRevokedHandler } from './app/meal-consent-revoked.handler.js';
import { MealPhotoPolicy } from './app/meal-photo-policy.js';
import { MealHandler } from './app/meal.handler.js';
import { MealsService } from './app/meals.service.js';
import { MealRepository } from './infra/meal.repository.js';

/** Refeições (HIST-ET-023) e análise de refeição por foto (HIST-ET-024; rotas 86 e 87 ainda respondem 501). */
@Module({
  imports: [AccessModule, MediaModule],
  controllers: [MealsController, AnalysisController],
  providers: [MealRepository, MealsService, MealHandler, MealPhotoPolicy, MealConsentRevokedHandler],
})
export class NutritionModule implements OnModuleInit {
  constructor(
    private readonly sync: SyncRegistry,
    private readonly revoked: ConsentRevokedRegistry,
    private readonly policies: PhotoPolicyRegistry,
    private readonly handler: MealHandler,
    private readonly policy: MealPhotoPolicy,
    private readonly mealRevoked: MealConsentRevokedHandler,
  ) {}

  /** Registro por método (L-27): a operação `meal`, a revogação de (f) e a política da foto de refeição. */
  onModuleInit(): void {
    this.sync.register(this.handler);
    this.revoked.register(this.mealRevoked);
    this.policies.register(this.policy);
  }
}
