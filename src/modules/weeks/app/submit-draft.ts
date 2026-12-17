import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { VersionGuard } from './version-guard.js';
import { WeekViews } from './week-views.js';

@Injectable()
export class SubmitDraft {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly guard: VersionGuard,
    private readonly views: WeekViews,
  ) {}

  /** Rota 55: `draft` passa a `in_review` (a revisão não muda). Não valida regras: quem bloqueia é a aprovação. */
  submit(actor: Actor, versionId: string) {
    return this.db.transaction(async () => {
      const v = await this.guard.lockForChange(actor, versionId, { states: ['draft'] });
      if (!(await this.repo.submit(v.versionId))) throw new AppError('WEEK_NOT_EDITABLE', 409, [{ state: v.state }]);
      const fresh = await this.repo.find(versionId);
      if (!fresh) throw new NotFoundError();
      return this.views.coach(fresh);
    });
  }
}
