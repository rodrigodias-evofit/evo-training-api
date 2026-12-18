import { Inject, Injectable } from '@nestjs/common';
import { RULES, validateWeek, type AthleteContext, type InjuryRef, type Violation, type WeekTree } from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { AuditService } from '../../audit/index.js';
import { MarksService, ProfileService } from '../../athletes/index.js';
import { PDF_REQUESTER, type PdfRequestPort } from '../domain/pdf-request.port.js';
import type { VersionRow } from '../domain/week.types.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { ApproveRepository } from '../infra/approve.repository.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { HealthContext } from './health-context.js';
import { buildChangeSummary } from './summary.js';
import { TreeReader, exerciseIdsOf } from './tree-reader.js';
import { VersionGuard } from './version-guard.js';
import { WeekAccess } from './week-access.js';
import { WeekMethodContext, toMethodTree } from './week-method-context.js';

export interface ApproveInput { confirmedWarnings: string[]; restrictionConfirmed?: boolean }
const TITLES = new Map(RULES.map((r) => [r.id, r.titlePt]));

/** Violação como a rota devolve: título do motor, nome do exercício; a região da lesão nunca sai (L-57). */
function toViolationDto(v: Violation, names: ReadonlyMap<string, string>) {
  const { injuryRegion: _region, ...detail } = v.detail; // eslint-disable-line @typescript-eslint/no-unused-vars
  return {
    rule: v.rule, code: v.code, severity: v.severity, title: TITLES.get(v.rule) ?? '', dayIndex: v.dayIndex, itemId: v.itemId,
    exerciseName: v.itemId ? (names.get(v.itemId) ?? null) : null, suggestion: null, detail,
  };
}

@Injectable()
export class ApproveWeek {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly store: ApproveRepository,
    private readonly guard: VersionGuard,
    private readonly access: WeekAccess,
    private readonly health: HealthContext,
    private readonly reader: TreeReader,
    private readonly lookup: ExerciseLookup,
    private readonly base: WeekMethodContext,
    private readonly profile: ProfileService,
    private readonly marks: MarksService,
    private readonly audit: AuditService,
    @Inject(PDF_REQUESTER) private readonly pdf: PdfRequestPort,
  ) {}

  /** Rota 56. Uma transação, sem rede. Qualquer recusa desfaz tudo. A ordem das recusas é a do contrato. */
  approve(actor: Actor, versionId: string, body: ApproveInput) {
    return this.db.transaction(async () => {
      const v = await this.guard.lockForChange(actor, versionId, { states: ['draft', 'in_review'], why: 'week.approve' }); // 404, WEEK_NOT_EDITABLE, WEEK_GENERATING
      const grant = await this.access.forAthlete(actor, v.athleteId, 'week.approve'); // concessão C1, sem dado de saúde
      if (!(await this.repo.athleteIsActive(grant.athleteId))) throw new NotFoundError(); // aluno desativado: como a criação (create-week)

      // L-2, L-17, L-41: a lesão só é lida pelo AccessGate e só com `health` vigente. Sem ela, o treinador confirma na caixa.
      const healthOk = await this.health.healthOk(v.athleteId);
      const injuries: InjuryRef[] = healthOk ? await this.health.injuriesFor(actor, v.athleteId, 'week.approve') : [];
      let confirmBy: string | null = null;
      if (!healthOk) {
        if (body.restrictionConfirmed !== true && v.restrictionConfirmedAt === null) throw new AppError('RESTRICTION_CONFIRM_REQUIRED', 409);
        if (body.restrictionConfirmed === true) confirmBy = actor.userId;
      }

      // Revalidação no servidor, com o motor: o resultado da tela não conta.
      const days = await this.reader.read(v.versionId);
      const ids = exerciseIdsOf(days);
      const [refs, infos, previous] = await Promise.all([this.lookup.refs(ids), this.lookup.infos(ids), this.base.previousPublished(v.athleteId, v.startDate)]);
      const tree = toMethodTree(days, refs, new Map([...infos].map(([id, x]) => [id, x.videoQuery])));
      const ctx: AthleteContext = {
        intent: v.intent, previousPhase: previous?.phase ?? null, previousTree: previous?.tree ?? null, injuries,
        equipment: await this.profile.equipmentCodes(grant), marks: await this.marks.currentMarks(grant),
      };
      const { errors, warnings } = validateWeek(tree, ctx);
      const names = new Map(days.flatMap((d) => d.blocks.flatMap((b) => b.items.map((i) => [i.id, infos.get(i.exerciseId)?.namePt ?? ''] as const))));
      const hard = errors.filter((e) => e.rule !== 'R12');
      if (hard.length > 0) throw new AppError('WEEK_RULE_VIOLATION', 422, [{ violations: hard.map((e) => toViolationDto(e, names)) }]);
      const pending = errors.filter((e) => e.rule === 'R12');
      if (pending.length > 0) throw new AppError('WEEK_PENDING_CHANGES', 422, [{ itemIds: [...new Set(pending.flatMap((e) => (e.itemId ? [e.itemId] : [])))] }]);
      const shown = [...new Set(warnings.map((w) => w.rule))].sort();
      const missing = shown.filter((r) => !body.confirmedWarnings.includes(r));
      if (missing.length > 0) throw new AppError('WARNING_NOT_CONFIRMED', 422, [{ codes: missing }]);

      // Resumo: a versão 1 compara com a semana anterior; da 2 em diante, com a versão que o aluno viu (L-104).
      const seen = v.versionNo > 1 ? await this.publishedTreeOfWeek(v) : null;
      const diffBase = seen ?? previous?.tree ?? null;
      const changeSummary = buildChangeSummary(diffBase, tree).summaryText;

      // A ordem importa: arquivar a anterior antes de publicar esta (índice parcial: uma publicada por semana).
      await this.store.archivePublished(v.weekId);
      const done = await this.store.publish({ versionId: v.versionId, actorId: actor.userId, changeSummary, warningsAck: shown, restrictionConfirmedBy: confirmBy });
      if (!done) throw new AppError('WEEK_NOT_EDITABLE', 409, [{ state: v.state }]);

      const requestId = currentContext()?.requestId ?? v.versionId;
      await this.pdf.requestWeekPdf(this.db.client(), { tenantId: v.tenantId, versionId: v.versionId, requestId }); // mesma transação: falha desfaz a aprovação
      await this.audit.record('week.approve', { objectType: 'week_version', objectId: v.versionId, subjectUserId: v.athleteId, meta: { versionNo: v.versionNo } });

      const fresh = await this.repo.find(v.versionId);
      if (!fresh?.publishedAt || !fresh.approvedAt) throw new NotFoundError();
      const approver = (await this.repo.userNames([actor.userId])).get(actor.userId) ?? '';
      return {
        versionId: fresh.versionId, weekId: fresh.weekId, versionNo: fresh.versionNo, state: 'published' as const, publishedAt: fresh.publishedAt.toISOString(),
        approvedAt: fresh.approvedAt.toISOString(), approvedByName: approver, changeSummary: fresh.changeSummary ?? '', warningsAck: fresh.warningsAck,
        pdfStatus: this.pdf.statusAfterRequest ?? ('none' as const),
      };
    });
  }

  /** Árvore da versão publicada da mesma semana (a base do resumo da versão 2 em diante), no vocabulário do motor. */
  private async publishedTreeOfWeek(v: VersionRow): Promise<WeekTree | null> {
    const pub = await this.store.publishedOfWeek(v.weekId);
    if (!pub) return null;
    const days = await this.reader.read(pub.versionId);
    const ids = exerciseIdsOf(days);
    const [refs, infos] = await Promise.all([this.lookup.refs(ids), this.lookup.infos(ids)]);
    return toMethodTree(days, refs, new Map([...infos].map(([id, x]) => [id, x.videoQuery])));
  }
}
