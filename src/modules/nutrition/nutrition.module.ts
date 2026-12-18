import { Module, type OnModuleInit } from '@nestjs/common';
import { JobRegistry, SweepRegistry } from '../../platform/queue/index.js';
import { SyncRegistry } from '../../platform/sync/index.js';
import { AccessModule, ConsentRevokedRegistry } from '../access/index.js';
import { AiModule } from '../ai/index.js';
import { MediaModule, PhotoDeletingHooks, PhotoPolicyRegistry } from '../media/index.js';
import { AnalysisController } from './api/analysis.controller.js';
import { MealsController } from './api/meals.controller.js';
import { AnalysisConsentRevokedHandler } from './app/analysis/analysis-consent-revoked.handler.js';
import { AnalysisPhotoHook } from './app/analysis/analysis-photo-hook.js';
import { AnalysisSweep } from './app/analysis/analysis-sweep.js';
import { MealAnalysisJob } from './app/analysis/analysis.job.js';
import { ConfirmAnalysis } from './app/analysis/confirm-analysis.js';
import { OpenRequests } from './app/analysis/open-requests.js';
import { RequestAnalysis } from './app/analysis/request-analysis.js';
import { MealConsentRevokedHandler } from './app/meal-consent-revoked.handler.js';
import { MealPhotoPolicy } from './app/meal-photo-policy.js';
import { MealHandler } from './app/meal.handler.js';
import { MealsService } from './app/meals.service.js';
import { AnalysisRepository } from './infra/analysis.repository.js';
import { MealRepository } from './infra/meal.repository.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { NutritionPrivacyParticipant } from './app/privacy.participant.js';

/** Refeições (HIST-ET-023) e análise de refeição por foto (HIST-ET-024). */
@Module({
  imports: [AccessModule, MediaModule, AiModule],
  controllers: [MealsController, AnalysisController],
  providers: [
    NutritionPrivacyParticipant,
    MealRepository, MealsService, MealHandler, MealPhotoPolicy, MealConsentRevokedHandler,
    // HIST-ET-024
    AnalysisRepository, OpenRequests, RequestAnalysis, ConfirmAnalysis, MealAnalysisJob, AnalysisConsentRevokedHandler, AnalysisPhotoHook, AnalysisSweep,
  ],
})
export class NutritionModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: NutritionPrivacyParticipant,
    private readonly sync: SyncRegistry,
    private readonly revoked: ConsentRevokedRegistry,
    private readonly policies: PhotoPolicyRegistry,
    private readonly handler: MealHandler,
    private readonly policy: MealPhotoPolicy,
    private readonly mealRevoked: MealConsentRevokedHandler,
    private readonly photoHooks: PhotoDeletingHooks,
    private readonly jobs: JobRegistry,
    private readonly sweeps: SweepRegistry,
    private readonly analysisRevoked: AnalysisConsentRevokedHandler,
    private readonly analysisPhotoHook: AnalysisPhotoHook,
    private readonly analysisJob: MealAnalysisJob,
    private readonly analysisSweep: AnalysisSweep,
  ) {}

  /**
   * Registro por método (L-27): a operação `meal`, a revogação de (f), a política da foto de refeição e, da HIST-ET-024, a revogação de (b) e (f)
   * para as análises (antes do tratador das refeições), o gancho da foto, o trabalhador `ai.meal` e a varredura da análise parada.
   */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant); // HIST-ET-027: participante de dados pessoais
    this.sync.register(this.handler);
    this.revoked.register(this.analysisRevoked);
    this.revoked.register(this.mealRevoked);
    this.policies.register(this.policy);
    this.photoHooks.register(this.analysisPhotoHook);
    this.jobs.register('ai.meal', (p) => this.analysisJob.handle(p));
    this.sweeps.register('nutrition.analysis', async () => {
      await this.analysisSweep.run();
    });
  }
}
