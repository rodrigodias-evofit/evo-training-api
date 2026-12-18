import { Module, type OnModuleInit } from '@nestjs/common';
import { Clock, SystemClock } from '../../platform/clock/index.js';
import { ENV, type Env } from '../../platform/config/index.js';
import { AuditModule } from '../audit/index.js';
import { AiRequestController } from './api/ai-request.controller.js';
import { AiUsageController } from './api/ai-usage.controller.js';
import { AiBudgetService } from './app/ai-budget.service.js';
import { AiRequestService } from './app/ai-request.service.js';
import { AnalyzeMealUseCase } from './app/analyze-meal.js';
import { WeekGenerationService } from './app/generate-week.service.js';
import { AiRequestSubjectRegistry } from './app/subject-registry.js';
import { AiRequestQuery, AiUsageQuery } from './app/usage.query.js';
import { UserLimit } from './app/user-limit.js';
import { AI_GATEWAY, type AiGateway } from './infra/ai-gateway.js';
import { AiBudgetRepository } from './infra/ai-budget.repository.js';
import { AiRequestsRepository } from './infra/ai-requests.repository.js';
import { FakeAiGateway } from './infra/fake-ai.gateway.js';
import { OpenRouterGateway } from './infra/openrouter.gateway.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { AiPrivacyParticipant } from './app/privacy.participant.js';

/** AI_PROVIDER escolhe a implementação; quem consome injeta só AI_GATEWAY. */
export function createGateway(env: Env): AiGateway {
  if (env.AI_PROVIDER === 'openrouter') {
    return new OpenRouterGateway(
      {
        nodeEnv: env.NODE_ENV, baseUrl: env.AI_BASE_URL, modelWeek: env.AI_MODEL_WEEK!, modelVision: env.AI_MODEL_VISION,
        priceInMicroPerMtok: env.AI_PRICE_IN_MICRO_PER_MTOK, priceOutMicroPerMtok: env.AI_PRICE_OUT_MICRO_PER_MTOK,
      },
      env.OPENROUTER_API_KEY!, // o esquema de ambiente já derrubou a partida sem chave
    );
  }
  return new FakeAiGateway({ nodeEnv: env.NODE_ENV });
}

@Module({
  imports: [AuditModule],
  controllers: [AiUsageController, AiRequestController],
  providers: [
    AiPrivacyParticipant,
    { provide: Clock, useClass: SystemClock },
    { provide: AI_GATEWAY, inject: [ENV], useFactory: createGateway },
    AiBudgetRepository,
    AiRequestsRepository,
    UserLimit,
    AiBudgetService,
    AiRequestService,
    WeekGenerationService,
    AnalyzeMealUseCase,
    AiRequestSubjectRegistry,
    AiUsageQuery,
    AiRequestQuery,
  ],
  exports: [AI_GATEWAY, AiRequestService, AiBudgetService, WeekGenerationService, AnalyzeMealUseCase, AiRequestSubjectRegistry],
})
export class AiModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly privacyParticipant: AiPrivacyParticipant,
  ) {}

  /** HIST-ET-027 (L-27): o participante de dados pessoais do módulo. */
  onModuleInit(): void {
    this.personalData.register(this.privacyParticipant);
  }
}
