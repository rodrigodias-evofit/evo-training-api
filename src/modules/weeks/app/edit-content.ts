import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AuditService } from '../../audit/index.js';
import { mergeContent, type DayIn } from '../domain/week-merge.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { ReviewRepository } from '../infra/review.repository.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { TreeReader } from './tree-reader.js';
import { TreeWriter } from './tree-writer.js';
import { VersionGuard } from './version-guard.js';
import { WeekViews } from './week-views.js';
import { WeekValidator, assertShape, assertUsableExercises } from './validate-week.js';

@Injectable()
export class EditContent {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly review: ReviewRepository,
    private readonly guard: VersionGuard,
    private readonly reader: TreeReader,
    private readonly writer: TreeWriter,
    private readonly lookup: ExerciseLookup,
    private readonly validator: WeekValidator,
    private readonly views: WeekViews,
    private readonly audit: AuditService,
  ) {}

  /**
   * Rota 51, uma transação, sem rede. Ordem das checagens (contrato): versão e vínculo (404), estado (WEEK_NOT_EDITABLE), geração em curso (WEEK_GENERATING),
   * If-Match ausente (428) ou diferente (REVISION_CONFLICT), exercícios e forma (422). A gravação NÃO falha por violação do motor: a aprovação é que bloqueia.
   */
  edit(actor: Actor, versionId: string, ifMatch: number | undefined, days: DayIn[]) {
    return this.db.transaction(async () => {
      const v = await this.guard.lockForChange(actor, versionId);
      if (ifMatch === undefined) throw new AppError('PRECONDITION_REQUIRED', 428);
      if (ifMatch !== v.revision) throw new AppError('REVISION_CONFLICT', 409, [{ currentRevision: v.revision }]);

      await assertUsableExercises(this.lookup, days);
      const merged = mergeContent(days, await this.reader.read(versionId));
      assertShape(merged);

      await this.writer.replaceTree(v.tenantId, versionId, merged.days);
      await this.review.touch(versionId, v.revision + 1, v.state === 'in_review' ? 'draft' : undefined);
      if (merged.confirmedByEdit > 0) {
        await this.audit.record('week.change_decision', { objectType: 'week_version', objectId: versionId, meta: { decision: 'confirmed', count: merged.confirmedByEdit } });
      }
      const fresh = await this.repo.find(versionId);
      if (!fresh) throw new NotFoundError();
      const validation = await this.validator.validate(actor, fresh, await this.reader.read(versionId));
      return { revision: fresh.revision, validation, version: await this.views.coach(fresh) };
    });
  }
}
