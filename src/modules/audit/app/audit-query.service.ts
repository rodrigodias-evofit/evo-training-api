import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { decodeTimeCursor, encodeTimeCursor } from '../../../platform/http/index.js';
import { AuditRepository } from '../infra/audit.repository.js';

const DAY_MS = 86_400_000;
export const MAX_SPAN_DAYS = 366;

export interface AuditQuery {
  action?: string;
  actorId?: string;
  subjectId?: string;
  from?: string;
  to?: string; // exclusivo
  cursor?: string;
  limit: number;
}

/**
 * Período (regra 422, L-89):
 *  - `from` e `to`: `from` > `to` e intervalo maior que 366 dias dão 422;
 *  - só `from`: vale até agora; se `from` for mais velho que 366 dias dá 422;
 *  - só `to`: a consulta olha os 366 dias antes de `to` (o início é implícito, sem erro);
 *  - nenhum dos dois: sem filtro de data (a ordem por data e o limite de 100 mantêm a consulta curta).
 */
export function resolvePeriod(q: Pick<AuditQuery, 'from' | 'to'>, now: Date): { from: string | null; to: string | null } {
  const from = q.from ? new Date(q.from) : null;
  const to = q.to ? new Date(q.to) : null;
  if (from && to) {
    if (from.getTime() > to.getTime()) throw new AppError('VALIDATION_FAILED', 422);
    if (to.getTime() - from.getTime() > MAX_SPAN_DAYS * DAY_MS) throw new AppError('VALIDATION_FAILED', 422);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  if (from) {
    if (now.getTime() - from.getTime() > MAX_SPAN_DAYS * DAY_MS) throw new AppError('VALIDATION_FAILED', 422);
    return { from: from.toISOString(), to: null };
  }
  if (to) return { from: new Date(to.getTime() - MAX_SPAN_DAYS * DAY_MS).toISOString(), to: to.toISOString() };
  return { from: null, to: null };
}

@Injectable()
export class AuditQueryService {
  constructor(
    private readonly db: Db,
    private readonly repo: AuditRepository,
  ) {}

  /** Só leitura: a consulta não grava auditoria (leitura gerando linha nunca terminaria). */
  list(q: AuditQuery) {
    const after = decodeTimeCursor(q.cursor);
    const period = resolvePeriod(q, new Date());
    return this.db.transaction(async () => {
      const rows = await this.repo.query({
        action: q.action ?? null,
        actorId: q.actorId ?? null,
        subjectId: q.subjectId ?? null,
        from: period.from,
        to: period.to,
        after,
        limit: q.limit,
      });
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      return {
        items: page.map((r) => ({
          id: r.id,
          occurredAt: r.occurred_at.toISOString(),
          action: r.action,
          actorUserId: r.actor_user_id,
          actorName: r.actor_name,
          objectType: r.object_type,
          objectId: r.object_id,
          subjectUserId: r.subject_user_id,
          subjectName: r.subject_name,
          meta: r.meta,
        })),
        nextCursor: rows.length > q.limit && last ? encodeTimeCursor(last.occurred_at, last.id) : null,
      };
    });
  }
}
