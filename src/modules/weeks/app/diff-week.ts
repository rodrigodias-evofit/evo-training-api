import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { ReviewRepository } from '../infra/review.repository.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { TreeReader, exerciseIdsOf } from './tree-reader.js';
import { buildChangeSummary } from './summary.js';
import { WeekAccess } from './week-access.js';
import { toMethodTree } from './week-method-context.js';
import type { TreeDay } from '../domain/week.types.js';

@Injectable()
export class DiffWeek {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly review: ReviewRepository,
    private readonly reader: TreeReader,
    private readonly lookup: ExerciseLookup,
    private readonly access: WeekAccess,
  ) {}

  private async treeOf(days: TreeDay[]) {
    const ids = exerciseIdsOf(days);
    const [refs, infos] = await Promise.all([this.lookup.refs(ids), this.lookup.infos(ids)]);
    return toMethodTree(days, refs, new Map([...infos].map(([id, x]) => [id, x.videoQuery])));
  }

  /** Rota 53. Só lê. A base é a semana anterior (versão 1) ou a versão anterior da mesma semana (versão 2 em diante); sem base, tudo é `added`. */
  diff(actor: Actor, versionId: string) {
    return this.db.transaction(async () => {
      const v = await this.repo.find(versionId);
      if (!v) throw new NotFoundError();
      await this.access.forVersionOf(actor, v.athleteId, 'week.read');
      const base = await this.review.baseOf(v);
      const current = await this.treeOf(await this.reader.read(versionId));
      const previous = base ? await this.treeOf(await this.reader.read(base.versionId)) : null;
      const s = buildChangeSummary(previous, current);
      return {
        previousVersionId: base?.versionId ?? null, baseKind: base?.kind ?? ('none' as const), previousStartDate: base?.startDate ?? null,
        counts: s.counts, items: s.items, summaryText: s.summaryText,
      };
    });
  }
}
