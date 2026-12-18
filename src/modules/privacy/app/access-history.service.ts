import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { decodeTimeCursor, encodeTimeCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ACCESS_HISTORY_ACTIONS } from '../api/privacy.dto.js';

/** Nome mostrado quando o ator já foi apagado (o mesmo que ACCOUNT_LIFECYCLE.markErased grava). */
const ERASED_NAME = 'Usuário apagado';

interface Row { id: string; occurred_at: Date; action: string; purpose: string | null; actor_roles: string | null; actor_name: string | null }

/**
 * Rota 102 (HIST-ET-027): quem abriu os dados de saúde e as fotos do aluno. Lê `audit_log` só do próprio aluno (`subject_user_id`),
 * só as ações `access.*` do histórico e só com ator humano diferente dele. A RLS limita à equipe. Nenhuma linha leva `meta` nem id de foto.
 * A rota não grava registro de acesso (é o próprio aluno).
 */
@Injectable()
export class AccessHistoryService {
  constructor(private readonly db: Db) {}

  page(actor: Actor, q: { cursor?: string; limit: number }) {
    const after = decodeTimeCursor(q.cursor);
    return this.db.transaction(async () => {
      const rows = await this.db.client().$queryRaw<Row[]>`
        SELECT a.id, a.occurred_at, a.action, a.meta ->> 'purpose' AS purpose, a.actor_roles, u.name AS actor_name
        FROM audit_log a
        LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.actor_user_id
        WHERE a.subject_user_id = ${actor.userId}::uuid
          AND a.action LIKE 'access.%' AND a.action = ANY(${[...ACCESS_HISTORY_ACTIONS]}::text[])
          AND a.actor_kind = 'user' AND a.actor_user_id IS NOT NULL AND a.actor_user_id <> ${actor.userId}::uuid
          AND (${after?.at ?? null}::timestamptz IS NULL OR (a.occurred_at, a.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
        ORDER BY a.occurred_at DESC, a.id DESC
        LIMIT ${q.limit + 1}::int`;
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return {
        items: page.map((r) => ({
          id: r.id,
          at: r.occurred_at.toISOString(),
          actorName: r.actor_name ?? ERASED_NAME,
          actorRole: (r.actor_roles ?? '').split(',').includes('coach') ? ('coach' as const) : ('admin' as const),
          action: r.action as (typeof ACCESS_HISTORY_ACTIONS)[number],
          scope: scopeOf(r.action, r.purpose),
        })),
        nextCursor: rows.length > q.limit && last ? encodeTimeCursor(last.occurred_at, last.id) : null,
      };
    });
  }
}

function scopeOf(action: string, purpose: string | null): 'health' | 'photo' | 'album' | 'other' {
  if (action === 'access.health_read') return 'health';
  if (action === 'access.photo_view' && purpose === 'meal') return 'photo';
  if (action === 'access.photo_view' && purpose === 'album') return 'album';
  return 'other';
}
