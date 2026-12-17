// API inteira contra um banco de teste, com acesso direto aos serviços do módulo `ai` (fases 1 a 3 do pedido).
import type { INestApplication } from '@nestjs/common';
import { AiBudgetService } from '../../src/modules/ai/app/ai-budget.service.js';
import { AiRequestService } from '../../src/modules/ai/app/ai-request.service.js';
import { AiRequestSubjectRegistry } from '../../src/modules/ai/app/subject-registry.js';
import { WeekGenerationService } from '../../src/modules/ai/app/generate-week.service.js';
import { AI_GATEWAY } from '../../src/modules/ai/infra/ai-gateway.js';
import type { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { Db } from '../../src/platform/db/index.js';
import { createTestApp } from '../support/app.js';

export interface TestAi {
  app: INestApplication;
  db: Db;
  service: AiRequestService;
  budget: AiBudgetService;
  generation: WeekGenerationService;
  registry: AiRequestSubjectRegistry;
  fake: FakeAiGateway;
  close(): Promise<void>;
}

export async function buildTestAi(appUrl: string, opsUrl?: string, env: Record<string, string> = {}, poolMax = 20): Promise<TestAi> {
  for (const k of Object.keys(process.env)) if (k.startsWith('AI_') && k !== 'AI_PROVIDER') delete process.env[k];
  Object.assign(process.env, env);
  const app = await createTestApp({ appUrl, opsUrl, poolMax });
  return {
    app,
    db: app.get(Db),
    service: app.get(AiRequestService),
    budget: app.get(AiBudgetService),
    generation: app.get(WeekGenerationService),
    registry: app.get(AiRequestSubjectRegistry),
    fake: app.get(AI_GATEWAY) as FakeAiGateway,
    close: () => app.close(),
  };
}
