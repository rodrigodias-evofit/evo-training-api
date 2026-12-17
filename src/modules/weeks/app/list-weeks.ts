import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { WeekAccess } from './week-access.js';

export interface ListWeeksQuery { from?: string; to?: string; cursor?: string; limit: number }

@Injectable()
export class ListWeeks {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly access: WeekAccess,
  ) {}

  /** Rota 49. Para o aluno só entram semanas com versão publicada, e nenhum dado de rascunho aparece. */
  list(actor: Actor, athleteParam: string, q: ListWeeksQuery) {
    return this.db.transaction(async () => {
      const grant = await this.access.forAthlete(actor, athleteParam, 'week.read');
      if (q.from && q.to && q.from > q.to) throw new AppError('VALIDATION_FAILED', 422);
      const cursorId = decodeIdCursor(q.cursor);
      const after = cursorId ? await this.repo.positionOfWeek(cursorId, grant.athleteId) : null;
      if (cursorId && !after) throw new AppError('VALIDATION_FAILED', 400);
      const onlyPublished = grant.kind === 'self';
      const rows = await this.repo.list({
        athleteId: grant.athleteId, from: q.from ?? null, to: q.to ?? null, after: after ? { startDate: after.startDate, weekId: cursorId! } : null, onlyPublished, limit: q.limit,
      });
      const page = rows.slice(0, q.limit);
      return {
        items: page.map((r) => ({
          weekId: r.week_id, startDate: r.start_date, versionId: r.version_id, versionNo: r.version_no, state: r.state, intent: r.intent,
          publishedAt: r.published_at ? r.published_at.toISOString() : null, hasOpenDraft: r.open_id !== null, openVersionId: r.open_id, openState: r.open_state,
        })),
        nextCursor: rows.length > q.limit ? encodeIdCursor(page[page.length - 1]!.week_id) : null,
      };
    });
  }
}
