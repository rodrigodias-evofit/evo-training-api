import { Injectable, Logger } from '@nestjs/common';
import { isRetestDue, validateWeek, filterExercises, type AthleteContext, type ExerciseRef, type InjuryRef, type WeekTree } from '../../../method/index.js';
import { Clock } from '../../../platform/clock/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import type { JobPayload } from '../../../platform/queue/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessGate } from '../../access/index.js';
import {
  AiRequestService, ExerciseAliases, WeekGenerationService, baseItemsOf, type AiResult, type WeekAiRequest, type WeekDraft, type Usage,
} from '../../ai/index.js';
import { InjuryService, MarksService, ProfileService } from '../../athletes/index.js';
import { CatalogReader } from '../../catalog/index.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import type { VersionRow } from '../domain/week.types.js';
import { buildAiInput, forbiddenFor } from './build-ai-input.js';
import { draftToMethodTree, draftToNewDays } from './draft-to-tree.js';
import { todayInZone } from './today.js';
import { WeekAccess } from './week-access.js';
import { WeekMethodContext } from './week-method-context.js';
import { TreeWriter } from './tree-writer.js';

/** Tudo o que a fase 1 deixa pronto para a chamada à IA (fase 2) e para a gravação (fase 3). Nenhum campo é devolvido por rota. */
interface Plan {
  aiRequestId: string;
  tenantId: string;
  versionId: string;
  athleteId: string;
  coachId: string;
  healthAtStart: boolean;
  request: WeekAiRequest;
  aliases: ExerciseAliases;
  forbidden: string[];
  validate: (draft: WeekDraft) => string[];
  refs: Map<string, ExerciseRef>;
  videoQueries: Map<string, string>;
  previousTree: WeekTree | null;
  previousPhase: AthleteContext['previousPhase'];
  intent: VersionRow['intent'];
}

const coachActor = (userId: string): Actor => ({ userId, sessionId: 'job', roles: { admin: false, coach: true, athlete: false } });
const isDenied = (e: unknown): boolean => e instanceof ForbiddenError || e instanceof NotFoundError || (e instanceof AppError && (e.status === 403 || e.status === 404));

/**
 * Trabalhador `ai.week`, três fases (o `objectId` do trabalho é o id do PEDIDO de IA, não o da versão: assim o pedido é acertado mesmo se a versão foi apagada).
 * 1. Transação curta: reivindica o pedido, confere vínculo e autorização, monta o pedido sem dado pessoal.
 * 2. Sem transação: chama a IA.
 * 3. Transação curta: confere TUDO de novo (versão, vínculo, autorização de saúde) e só então grava. Em qualquer descarte o custo fica registrado.
 * Trabalho repetido não paga duas vezes: só quem leva o pedido de `queued` para `running` chama a IA, e só quem fecha o pedido grava a árvore.
 */
@Injectable()
export class AiWeekWorker {
  private readonly log = new Logger('AiWeekWorker');

  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly access: WeekAccess,
    private readonly repo: WeeksRepository,
    private readonly aiRequests: AiRequestService,
    private readonly generation: WeekGenerationService,
    private readonly profile: ProfileService,
    private readonly marks: MarksService,
    private readonly injuries: InjuryService,
    private readonly catalog: CatalogReader,
    private readonly lookup: ExerciseLookup,
    private readonly methodCtx: WeekMethodContext,
    private readonly writer: TreeWriter,
    private readonly clock: Clock,
  ) {}

  async handle(p: JobPayload): Promise<void> {
    let stage: 'prepare' | 'call' | 'save' = 'prepare';
    let usage: Usage | undefined;
    try {
      const plan = await this.prepare(p);
      if (!plan) return;
      stage = 'call';
      const result = await this.generation.generate({
        req: plan.request, aliases: plan.aliases, base: baseItemsOf(plan.request), validate: plan.validate, forbidden: plan.forbidden, requestId: p.requestId, tenantId: p.tenantId,
      });
      usage = result.usage;
      stage = 'save';
      await this.finish(plan, result);
    } catch (e) {
      this.log.error(`AI_WEEK errorCode=WORKER_FAILED stage=${stage} kind=${e instanceof Error ? e.constructor.name : 'unknown'}`); // nunca a mensagem: pode trazer dado
      // Antes da chamada: nada saiu, custo 0. Depois dela: usa o custo conhecido, ou cobra a reserva se o pedido pode ter saído (L-102).
      if (stage === 'prepare') await this.aiRequests.settle(p.objectId, { ok: false, failureCode: 'AI_PROVIDER_ERROR' });
      else if (usage) await this.aiRequests.settle(p.objectId, { ok: false, failureCode: 'AI_PROVIDER_ERROR', usage });
      else await this.aiRequests.settleSent(p.objectId, 'AI_PROVIDER_ERROR');
    }
  }

  /** Fase 1. Devolve `null` quando não há o que chamar (o pedido já foi acertado aqui ou por outro trabalhador). */
  private prepare(p: JobPayload): Promise<Plan | null> {
    return this.db.transaction(async () => {
      if (!(await this.aiRequests.markRunning(p.objectId))) return null; // outro trabalhador tem o pedido, ou ele já foi acertado
      const cancel = async (): Promise<null> => {
        await this.aiRequests.settle(p.objectId, { ok: false, failureCode: 'AI_BAD_REQUEST' }); // a chamada não saiu: custo 0
        return null;
      };
      const v = await this.repo.findByAiRequest(p.objectId);
      if (!v || v.state !== 'draft' || !(await this.repo.athleteIsActive(v.athleteId))) return cancel();
      const actor = coachActor(v.createdBy);
      let grant;
      try {
        grant = await this.access.forAthlete(actor, v.athleteId, 'week.read'); // o vínculo do treinador com o aluno ainda existe?
      } catch (e) {
        if (isDenied(e)) return cancel();
        throw e;
      }
      const prof = await this.profile.get(actor, v.athleteId);
      if (!prof.complete || !prof.level || prof.daysPerWeek === null || prof.minutesPerSession === null) return cancel();

      // L-2/L-41: só `forSystem` (nulo sem autorização em vigor, texto antigo incluso) abre a lesão, e só para filtrar a lista.
      const hgrant = await this.gate.forSystem(v.athleteId, ['health'], 'generation.context');
      const injuries: InjuryRef[] = hgrant ? (await this.injuries.activeRestrictionsForGeneration(hgrant)).injuries : [];
      const marks = await this.marks.currentMarks(grant);
      const equipment = await this.profile.equipmentCodes(grant);
      const f = filterExercises(await this.catalog.refs(), { intent: v.intent, injuries, equipment });
      if (f.manualPlanRequired || f.allowed.length === 0) return cancel();

      const previous = await this.methodCtx.previousPublished(v.athleteId, v.startDate);
      const { request, aliases } = buildAiInput({
        level: prof.level, daysPerWeek: prof.daysPerWeek, minutesPerSession: prof.minutesPerSession, equipment, intent: v.intent, phase: v.phase,
        marksOf: Object.keys(marks), allowed: f.allowed, previousDays: previous?.days ?? null,
      });
      const people = new Map((await this.repo.identities([v.athleteId, v.coachId])).map((x) => [x.id, x]));
      const athlete = people.get(v.athleteId);
      const coach = people.get(v.coachId);
      if (!athlete || !coach) return cancel();
      const refs = new Map(f.allowed.map((r) => [r.code, r]));
      const videoQueries = new Map([...(await this.lookup.infos(f.allowed.map((r) => r.code)))].map(([id, x]) => [id, x.videoQuery]));
      const ctx: AthleteContext = { intent: v.intent, previousPhase: previous?.phase ?? null, previousTree: previous?.tree ?? null, injuries, equipment, marks };
      return {
        aiRequestId: p.objectId, tenantId: p.tenantId, versionId: v.versionId, athleteId: v.athleteId, coachId: v.coachId, healthAtStart: hgrant !== null,
        request, aliases, forbidden: forbiddenFor(athlete, coach), refs, videoQueries, previousTree: ctx.previousTree, previousPhase: ctx.previousPhase, intent: v.intent,
        validate: (draft) => validateWeek(draftToMethodTree(draft, refs, videoQueries), ctx).errors.map((x) => x.rule), // o validateWeek do motor, não o da IA
      };
    });
  }

  /** Fase 3. Uma transação: o acerto do pedido e a árvore entram juntos ou nenhum entra. */
  private finish(plan: Plan, result: AiResult<WeekDraft>): Promise<void> {
    return this.db.transaction(async () => {
      if (!result.ok) {
        // A versão continua `draft` e vazia, e o editor fica livre. O custo da tentativa fica registrado.
        await this.aiRequests.settle(plan.aiRequestId, { ok: false, failureCode: result.failure.code, usage: result.usage });
        return;
      }
      const usage = result.usage;
      const discard = async (code: 'AI_BAD_REQUEST' | 'AI_INVALID_OUTPUT'): Promise<void> => {
        await this.aiRequests.settle(plan.aiRequestId, { ok: false, failureCode: code, usage }); // descarta o resultado e mantém o custo
      };
      const v = await this.repo.lockByAiRequest(plan.aiRequestId); // o apagamento da versão espera esta trava, ou já terminou
      if (!v || v.state !== 'draft') return discard('AI_BAD_REQUEST');
      const actor = coachActor(v.createdBy);
      let grant;
      try {
        grant = await this.access.forAthlete(actor, v.athleteId, 'week.read'); // vínculo encerrado durante a geração
      } catch (e) {
        if (isDenied(e)) return discard('AI_BAD_REQUEST');
        throw e;
      }
      if (!(await this.repo.athleteIsActive(v.athleteId))) return discard('AI_BAD_REQUEST');

      // Segunda conferência da autorização de saúde. Revogada no meio: o resultado foi filtrado por lesão e não pode ser gravado.
      const hgrant = await this.gate.forSystem(v.athleteId, ['health'], 'generation.context');
      if (plan.healthAtStart && !hgrant) return discard('AI_BAD_REQUEST');
      const injuries: InjuryRef[] = hgrant ? (await this.injuries.activeRestrictionsForGeneration(hgrant)).injuries : [];
      const equipment = await this.profile.equipmentCodes(grant);
      const marks = await this.marks.currentMarks(grant);
      const draft = result.data;
      const errors = validateWeek(draftToMethodTree(draft, plan.refs, plan.videoQueries), {
        intent: plan.intent, previousPhase: plan.previousPhase, previousTree: plan.previousTree, injuries, equipment, marks,
      }).errors;
      if (errors.length > 0) return discard('AI_INVALID_OUTPUT'); // a validação que vale é a do motor, com o estado de agora

      if (!(await this.aiRequests.settle(plan.aiRequestId, { ok: true, usage }))) return; // o varredor já fechou o pedido: não grava
      const dates = await this.marks.currentMarkDates(grant);
      const today = todayInZone(this.clock.now(), await this.repo.teamTimezone());
      await this.writer.replaceTree(plan.tenantId, v.versionId, draftToNewDays(draft, (id) => (dates[id] ? isRetestDue(dates[id]!, today) : false)));
      await this.repo.bumpRevision(v.versionId, v.revision + 1);
    });
  }
}
