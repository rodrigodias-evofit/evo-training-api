import { Injectable } from '@nestjs/common';
import { METHOD_VERSION, filterExercises, hasActiveInjury, nextPhase, reasonForIntent, type InjuryRef, type Intent } from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { BossService } from '../../../platform/queue/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { AiRequestService } from '../../ai/index.js';
import { MarksService, ProfileService } from '../../athletes/index.js';
import { CatalogReader } from '../../catalog/index.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { HealthContext } from './health-context.js';
import { WeekAccess } from './week-access.js';
import { TreeWriter } from './tree-writer.js';

export interface CreateWeekInput { startDate: string; intent: Intent; startedFrom: 'previous' | 'ai' | 'empty'; restrictionConfirmed?: boolean }

@Injectable()
export class CreateWeek {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly access: WeekAccess,
    private readonly health: HealthContext,
    private readonly profile: ProfileService,
    private readonly marks: MarksService,
    private readonly catalog: CatalogReader,
    private readonly aiRequests: AiRequestService,
    private readonly boss: BossService,
    private readonly writer: TreeWriter,
  ) {}

  /**
   * Rota 48, uma transação só: se qualquer passo falha, nada fica (nem semana, nem reserva de IA, nem trabalho na fila).
   * A trava por aluno põe dois pedidos ao mesmo tempo em fila: o segundo vê a semana do primeiro e recebe WEEK_OVERLAP, sem reservar custo.
   * A ordem das recusas é a do contrato.
   */
  create(actor: Actor, athleteId: string, body: CreateWeekInput): Promise<{ weekId: string; versionId: string; aiRequestId: string | null }> {
    const tenantId = currentContext()?.tenantId;
    if (!tenantId) throw new Error('create exige a equipe no contexto');
    return this.db.transaction(async () => {
      const grant = await this.access.forAthlete(actor, athleteId, 'week.write');
      if (!(await this.repo.athleteIsActive(grant.athleteId))) throw new NotFoundError();
      await this.repo.lockAthlete(grant.athleteId);

      const completeness = await this.profile.completeness(grant);
      if (!completeness.complete) throw new AppError('PROFILE_INCOMPLETE', 422, [{ missing: completeness.missing }]);

      const near = await this.repo.nearbyWeek(grant.athleteId, body.startDate);
      if (near) throw new AppError('WEEK_OVERLAP', 409, [{ weekId: near.weekId, startDate: near.startDate }]);

      // L-2, L-17, L-41: sem a autorização health em vigor, o servidor desconhece lesão e o treinador marca a caixa.
      const healthOk = await this.health.healthOk(grant.athleteId);
      if (!healthOk && body.restrictionConfirmed !== true) throw new AppError('RESTRICTION_CONFIRM_REQUIRED', 409);
      const injuries: InjuryRef[] = healthOk ? await this.health.injuriesFor(actor, grant.athleteId, 'week.write') : [];

      const prev = await this.repo.previousPublished(grant.athleteId, body.startDate);
      const hasInj = hasActiveInjury(injuries);
      const reason = reasonForIntent(prev?.phase ?? null, body.intent, hasInj);
      if (reason !== 'ok') throw new AppError('WEEK_RULE_VIOLATION', 422, [{ intent: body.intent, reason }]);
      const phase = nextPhase(prev?.phase ?? null, body.intent, hasInj);
      if (phase === null) throw new AppError('WEEK_RULE_VIOLATION', 422, [{ intent: body.intent, reason: 'NOT_ALLOWED_FROM_PHASE' }]);
      if (body.intent === 'pico' && Object.keys(await this.marks.currentMarks(grant)).length === 0) {
        throw new AppError('WEEK_RULE_VIOLATION', 422, [{ intent: body.intent, reason: 'NO_ONE_RM_FOR_PEAK' }]);
      }
      if (body.startedFrom === 'ai') {
        const f = filterExercises(await this.catalog.refs(), { intent: body.intent, injuries, equipment: await this.profile.equipmentCodes(grant) });
        if (f.manualPlanRequired) throw new AppError('INJURY_NEEDS_MANUAL_PLAN', 409);
      }
      if (body.startedFrom === 'previous' && !prev) throw new AppError('VALIDATION_FAILED', 422, [{ field: 'startedFrom' }]);

      // Só aqui o custo é reservado: pedido recusado antes não toca no orçamento. Se algo abaixo falha, a transação desfaz a reserva junto.
      const aiRequestId = body.startedFrom === 'ai' ? (await this.aiRequests.begin({ kind: 'week', requestedBy: actor.userId, athleteId: grant.athleteId })).aiRequestId : null;
      const weekId = await this.repo.insertWeek({ tenantId, athleteId: grant.athleteId, coachId: actor.userId, startDate: body.startDate });
      const versionId = await this.repo.insertFirstVersion({
        tenantId, weekId, intent: body.intent, phase, source: body.startedFrom === 'ai' ? 'ai' : body.startedFrom === 'previous' ? 'copy' : 'manual',
        startedFrom: body.startedFrom, methodVersion: METHOD_VERSION, aiRequestId, createdBy: actor.userId, restrictionConfirmedBy: healthOk ? null : actor.userId,
      });
      if (body.startedFrom === 'previous') await this.writer.copyTree(tenantId, prev!.versionId, versionId);
      if (aiRequestId) await this.boss.enqueue('ai.week', aiRequestId);
      return { weekId, versionId, aiRequestId };
    });
  }
}
