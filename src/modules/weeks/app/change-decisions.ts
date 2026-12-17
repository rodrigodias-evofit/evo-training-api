import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AuditService } from '../../audit/index.js';
import type { TreeDay } from '../domain/week.types.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { ReviewRepository } from '../infra/review.repository.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { TreeReader } from './tree-reader.js';
import { WeekValidator } from './validate-week.js';
import { VersionGuard } from './version-guard.js';
import { WeekViews } from './week-views.js';

export interface DecisionIn { itemId: string; decision: 'confirm' | 'revert' }
export interface PendingChange { itemId: string; dayIndex: number; exerciseName: string; field: 'pct_1rm' | 'rpe'; from: number; to: number }

/** O que ainda falta decidir, na ordem da árvore. */
export async function pendingOf(days: TreeDay[], lookup: ExerciseLookup): Promise<PendingChange[]> {
  const infos = await lookup.infos(days.flatMap((d) => d.blocks.flatMap((b) => b.items.filter((i) => i.change?.state === 'pending').map((i) => i.exerciseId))));
  return days.flatMap((d) => d.blocks.flatMap((b) => b.items.flatMap((i): PendingChange[] =>
    i.change?.state === 'pending'
      ? [{ itemId: i.id, dayIndex: d.dayIndex, exerciseName: infos.get(i.exerciseId)?.namePt ?? '', field: i.change.field, from: i.change.from, to: i.change.to }]
      : [])));
}

@Injectable()
export class ChangeDecisions {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly review: ReviewRepository,
    private readonly guard: VersionGuard,
    private readonly reader: TreeReader,
    private readonly lookup: ExerciseLookup,
    private readonly validator: WeekValidator,
    private readonly views: WeekViews,
    private readonly audit: AuditService,
  ) {}

  /**
   * Rota 54: a lista inteira ou nada (uma transação; qualquer erro a desfaz). Item de outra versão ou de outra equipe: 404.
   * Item repetido na lista ou que não está `pending`: CHANGE_NOT_PENDING. `revision` sobe 1 por chamada; o estado da versão não muda.
   */
  decide(actor: Actor, versionId: string, ifMatch: number | undefined, decisions: DecisionIn[]) {
    return this.db.transaction(async () => {
      const v = await this.guard.lockForChange(actor, versionId);
      if (ifMatch !== undefined && ifMatch !== v.revision) throw new AppError('REVISION_CONFLICT', 409, [{ currentRevision: v.revision }]);

      const unique = [...new Set(decisions.map((d) => d.itemId))];
      const rows = new Map((await this.review.lockItems(versionId, unique)).map((r) => [r.id, r]));
      if (unique.some((id) => !rows.has(id))) throw new NotFoundError();
      const bad = decisions.find((d, i) => decisions.findIndex((x) => x.itemId === d.itemId) !== i || rows.get(d.itemId)!.state !== 'pending');
      if (bad) throw new AppError('CHANGE_NOT_PENDING', 409, [{ itemId: bad.itemId }]);

      for (const d of decisions) {
        if (d.decision === 'confirm') await this.review.confirm(d.itemId);
        else await this.review.revert(d.itemId);
      }
      await this.review.touch(versionId, v.revision + 1);
      for (const [decision, kind] of [['confirmed', 'confirm'], ['reverted', 'revert']] as const) {
        const count = decisions.filter((d) => d.decision === kind).length;
        if (count > 0) await this.audit.record('week.change_decision', { objectType: 'week_version', objectId: versionId, meta: { decision, count } });
      }

      const fresh = await this.repo.find(versionId);
      if (!fresh) throw new NotFoundError();
      const days = await this.reader.read(versionId);
      return {
        revision: fresh.revision, pending: await pendingOf(days, this.lookup), validation: await this.validator.validate(actor, fresh, days),
        version: await this.views.coach(fresh),
      };
    });
  }
}
