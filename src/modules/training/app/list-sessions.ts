import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { TrainingRepository } from '../infra/training.repository.js';
import { SessionAccess } from './session-access.js';

export interface SessionListQuery { from?: string; to?: string; cursor?: string; limit: number }

@Injectable()
export class ListSessions {
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
    private readonly access: SessionAccess,
  ) {}

  /** Rota 65. Mais recente primeiro; sem apagadas; sem a nota da sessão. */
  list(actor: Actor, athleteParam: string, q: SessionListQuery) {
    if (q.from !== undefined && q.to !== undefined && q.from > q.to) throw new AppError('VALIDATION_FAILED', 422);
    const cursorId = decodeIdCursor(q.cursor);
    return this.db.transaction(async () => {
      const athleteId = await this.access.athleteOf(actor, athleteParam);
      const rows = await this.repo.listSessions({ athleteId, from: q.from ?? null, to: q.to ?? null, cursorId, limit: q.limit });
      const page = rows.slice(0, q.limit);
      return {
        items: page.map((r) => ({
          id: r.id, weekVersionId: r.week_version_id, dayIndex: r.day_index, startedAt: r.started_at.toISOString(), finishedAt: r.finished_at?.toISOString() ?? null,
          effortRpe: r.effort_rpe, setsDone: r.sets_done, madeOnSupersededVersion: r.superseded, receivedAt: r.received_at.toISOString(),
        })),
        nextCursor: rows.length > q.limit ? encodeIdCursor(page[page.length - 1]!.id) : null,
      };
    });
  }
}
