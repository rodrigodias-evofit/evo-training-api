import { Inject, Injectable, Logger } from '@nestjs/common';
import { Db } from '../../../../platform/db/index.js';
import { FLAG_READER, type FlagReader } from '../../../../platform/features/index.js';
import type { JobPayload } from '../../../../platform/queue/index.js';
import { AccessGate } from '../../../access/index.js';
import { AiRequestService, AnalyzeMealUseCase, buildForbidden, type MealAnalysisResult, type Usage } from '../../../ai/index.js';
import { PhotoService } from '../../../media/index.js';
import { AnalysisRepository } from '../../infra/analysis.repository.js';
import { OpenRequests } from './open-requests.js';

/** O que a fase 1 deixa pronto para a chamada. Nenhum campo vai para registro. */
interface Plan {
  analysisId: string;
  aiRequestId: string;
  photoId: string;
  forbidden: string[];
}

const NO_PERSON = { name: null, email: null, phone: null, birthDate: null };

/**
 * Trabalho `ai.meal` (HIST-ET-024), três fases. O `objectId` é o id da análise. Sem ator de rota: a autorização vem de `AccessGate.forSystem`.
 * 1. Transação curta: reivindica o pedido de IA, repete a chave e (b) e (f), monta a lista do que não pode sair.
 * 2. Sem transação: lê os bytes da foto (só foto `meal` ativa) e chama a IA.
 * 3. Transação curta: repete (b) e (f) e o estado da análise; só então grava a estimativa. A refeição e a foto nunca mudam aqui.
 * Imagem, descrição e estimativa nunca vão para registro: só códigos.
 */
@Injectable()
export class MealAnalysisJob {
  private readonly log = new Logger('MealAnalysisJob');

  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly repo: AnalysisRepository,
    private readonly aiRequests: AiRequestService,
    private readonly analyze: AnalyzeMealUseCase,
    private readonly photos: PhotoService,
    private readonly open: OpenRequests,
    @Inject(FLAG_READER) private readonly flags: FlagReader,
  ) {}

  async handle(p: JobPayload): Promise<void> {
    let stage: 'prepare' | 'call' | 'save' = 'prepare';
    let plan: Plan | null = null;
    let usage: Usage | undefined;
    try {
      plan = await this.prepare(p.objectId);
      if (!plan) return;
      stage = 'call';
      let bytes: Buffer;
      try {
        bytes = await this.photos.readMealPhotoBytes(plan.photoId);
      } catch {
        // Foto apagada no meio, objeto ausente ou foto que não é de refeição: nada saiu, custo 0.
        await this.end(plan, 'failed', 'PHOTO_UNAVAILABLE', { ok: false, failureCode: 'AI_BAD_REQUEST' });
        return;
      }
      const result = await this.analyze.run({ imageJpeg: bytes, forbidden: plan.forbidden, requestId: p.requestId, tenantId: p.tenantId });
      bytes.fill(0);
      usage = result.usage;
      stage = 'save';
      await this.finish(plan, result);
    } catch (e) {
      this.log.error(`AI_MEAL errorCode=WORKER_FAILED stage=${stage} kind=${e instanceof Error ? e.constructor.name : 'unknown'}`); // nunca a mensagem
      if (!plan) return; // a fase 1 desfez a transação: o pedido continua na fila e a varredura o fecha
      const opened = plan; // constante: a função da transação abaixo enxerga o plano já conferido
      const settle = stage === 'prepare' ? { ok: false as const, failureCode: 'AI_PROVIDER_ERROR' as const }
        : usage ? { ok: false as const, failureCode: 'AI_PROVIDER_ERROR' as const, usage } : null;
      try {
        if (settle) await this.end(opened, 'failed', 'AI_PROVIDER_ERROR', settle);
        else await this.db.transaction(async () => {
          await this.repo.markEnded(opened.analysisId, 'failed', 'AI_PROVIDER_ERROR');
          await this.aiRequests.settleSent(opened.aiRequestId, 'AI_PROVIDER_ERROR'); // pode ter saído sem custo conhecido: cobra a reserva (L-102)
        });
      } catch {
        this.log.error('AI_MEAL errorCode=END_FAILED');
      }
    }
  }

  /** Fase 1. `null` quando não há o que chamar. */
  private prepare(analysisId: string): Promise<Plan | null> {
    return this.db.transaction(async () => {
      const a = await this.repo.lockForJob(analysisId);
      if (!a) return null; // a análise sumiu (foto ou refeição apagada): quem apagou já acertou o pedido
      if (a.status !== 'pending') {
        await this.open.closeQueued([a.ai_request_id]); // descartada pela revogação antes de rodar: a chamada não sai, custo 0
        return null;
      }
      if (!(await this.aiRequests.markRunning(a.ai_request_id))) {
        await this.repo.markEnded(a.id, 'failed', 'AI_TIMEOUT'); // a varredura já fechou o pedido
        return null;
      }
      const stop = async (code: 'FEATURE_DISABLED' | 'CONSENT_REVOKED'): Promise<null> => {
        await this.repo.markEnded(a.id, 'failed', code);
        await this.aiRequests.settle(a.ai_request_id, { ok: false, failureCode: 'AI_BAD_REQUEST' }); // a chamada não saiu: custo 0
        return null;
      };
      if (!(await this.flags.isEnabled('real_photo_ai'))) return stop('FEATURE_DISABLED');
      if (!(await this.gate.forSystem(a.athlete_id, ['meal_ai', 'health_diary'], 'meal.analyze'))) return stop('CONSENT_REVOKED');
      const person = await this.repo.identity(a.athlete_id);
      const forbidden = buildForbidden({ athlete: { ...NO_PERSON, ...person }, coach: NO_PERSON });
      if (a.description.trim().length >= 3) forbidden.push(a.description.trim());
      return { analysisId: a.id, aiRequestId: a.ai_request_id, photoId: a.photo_id, forbidden };
    });
  }

  /** Fase 3. O acerto do pedido e a estimativa entram juntos ou nenhum entra. */
  private finish(plan: Plan, result: MealAnalysisResult): Promise<void> {
    return this.db.transaction(async () => {
      const a = await this.repo.lockForJob(plan.analysisId);
      const failureCode = result.ok ? 'AI_BAD_REQUEST' : result.failure.code === 'FEATURE_DISABLED' ? 'AI_BAD_REQUEST' : result.failure.code;
      if (!a || a.status !== 'pending') {
        // Apagada (foto, refeição) ou descartada (revogação, varredura) no meio: nada é gravado, o custo fica registrado.
        await this.aiRequests.settle(plan.aiRequestId, { ok: false, failureCode, usage: result.usage });
        return;
      }
      if (!result.ok && result.failure.code === 'FEATURE_DISABLED') {
        await this.end(plan, 'failed', 'FEATURE_DISABLED', { ok: false, failureCode: 'AI_BAD_REQUEST' });
        return;
      }
      // Segunda conferência: (b) ou (f) revogada, ou texto novo publicado, durante a chamada. Nada da estimativa é gravado.
      if (!(await this.gate.forSystem(a.athlete_id, ['meal_ai', 'health_diary'], 'meal.analyze'))) {
        await this.end(plan, 'discarded', 'CONSENT_REVOKED', { ok: false, failureCode, usage: result.usage });
        return;
      }
      if (!result.ok) {
        await this.end(plan, 'failed', failureCode, { ok: false, failureCode, usage: result.usage });
        return;
      }
      if (!(await this.aiRequests.settle(plan.aiRequestId, { ok: true, usage: result.usage }))) {
        await this.repo.markEnded(plan.analysisId, 'failed', 'AI_TIMEOUT'); // a varredura fechou o pedido: não grava
        return;
      }
      const e = result.data;
      await this.repo.markReady(plan.analysisId, { foods: e.foods, kcal: e.kcal, proteinG: e.proteinG, carbsG: e.carbsG, fatG: e.fatG, marginPct: e.marginPct });
    });
  }

  private end(plan: Plan, status: 'failed' | 'discarded', code: string, settle: Parameters<AiRequestService['settle']>[1]): Promise<void> {
    return this.db.transaction(async () => {
      await this.repo.markEnded(plan.analysisId, status, code);
      await this.aiRequests.settle(plan.aiRequestId, settle);
    });
  }
}
