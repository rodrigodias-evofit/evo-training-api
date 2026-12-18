export { AiModule } from './ai.module.js';
export { AI_GATEWAY } from './infra/ai-gateway.js';
export type { AiGateway, AiResult, AiFailure, CallCtx, Usage, FakeScenario, AiFailureCode } from './infra/ai-gateway.js';
export { FakeAiGateway } from './infra/fake-ai.gateway.js';
export { buildWeekRequest, baseItemsOf, type WeekAiInput } from './app/week-request.js';
export { ExerciseAliases } from './contracts/exercise-aliases.js';
export { buildForbidden, type PersonPii } from './infra/forbidden.js';
export { WeekGenerationService, type GenerateWeekInput } from './app/generate-week.service.js';
export { acceptWeekDraft, type BaseItem, type WeekValidator } from './app/accept-week-draft.js';
export { WeekDraftSchema, type WeekDraft, type WeekAiRequest, type AllowedExercise } from './contracts/week.js';
export type { Intent, Phase, BlockKind, Format } from './contracts/week.js';
export { AiRequestService, type SettleInput } from './app/ai-request.service.js';
export { AiRequestSubjectRegistry } from './app/subject-registry.js';
export { periodOf } from './domain/period.js';
export { AiBudgetService } from './app/ai-budget.service.js';
// HIST-ET-024: análise de refeição por foto.
export { AnalyzeMealUseCase, type AnalyzeMealInput, type MealAnalysisResult } from './app/analyze-meal.js';
export { MealEstimate, type MealAiRequest } from './contracts/meal.js';
export { AiPrivacyParticipant } from './app/privacy.participant.js';
