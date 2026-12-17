import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface AuditRow {
  tenantId: string | null;
  actorKind: 'user' | 'system' | 'operator';
  actorUserId: string | null;
  actorRoles: string | null;
  action: string;
  objectType: string | null;
  objectId: string | null;
  subjectUserId: string | null;
  requestId: string | null;
  meta: Record<string, unknown>;
}

export interface AuditQueryRow {
  id: string;
  occurred_at: Date;
  action: string;
  actor_user_id: string | null;
  actor_name: string | null;
  object_type: string | null;
  object_id: string | null;
  subject_user_id: string | null;
  subject_name: string | null;
  meta: Record<string, unknown>;
}

@Injectable()
export class AuditRepository {
  constructor(private readonly db: Db) {}

  /** Grava na transação ATUAL: se a ação desfaz, a linha some junto. */
  async insert(r: AuditRow): Promise<void> {
    await this.db.client().$executeRaw`
      INSERT INTO audit_log (tenant_id, actor_kind, actor_user_id, actor_roles, action, object_type, object_id,
                             subject_user_id, request_id, meta)
      VALUES (${r.tenantId}::uuid, ${r.actorKind}, ${r.actorUserId}::uuid, ${r.actorRoles}, ${r.action},
              ${r.objectType}, ${r.objectId}::uuid, ${r.subjectUserId}::uuid, ${r.requestId}, ${JSON.stringify(r.meta)}::jsonb)`;
  }

  /**
   * Consulta da rota 25: sempre só a equipe do contexto (filtro explícito, além da RLS). Linha sem equipe (`tenant_id` nulo) nunca sai.
   * `occurred_at` é timestamptz(3): o milissegundo do cursor é exato. Nome de usuário apagado (`erasing`, `erased`) ou removido vira nulo.
   */
  async query(f: {
    action: string | null;
    actorId: string | null;
    subjectId: string | null;
    from: string | null;
    to: string | null;
    after: { at: string; id: string } | null;
    limit: number;
  }): Promise<AuditQueryRow[]> {
    return this.db.client().$queryRaw<AuditQueryRow[]>`
      SELECT a.id, a.occurred_at, a.action, a.actor_user_id,
             CASE WHEN ua.status IN ('active', 'disabled') THEN ua.name END AS actor_name,
             a.object_type, a.object_id, a.subject_user_id,
             CASE WHEN us.status IN ('active', 'disabled') THEN us.name END AS subject_name,
             a.meta
      FROM audit_log a
      LEFT JOIN users ua ON ua.tenant_id = a.tenant_id AND ua.id = a.actor_user_id
      LEFT JOIN users us ON us.tenant_id = a.tenant_id AND us.id = a.subject_user_id
      WHERE a.tenant_id = app_tenant_id()
        AND (${f.action}::text IS NULL OR a.action = ${f.action}::text)
        AND (${f.actorId}::uuid IS NULL OR a.actor_user_id = ${f.actorId}::uuid)
        AND (${f.subjectId}::uuid IS NULL OR a.subject_user_id = ${f.subjectId}::uuid)
        AND (${f.from}::timestamptz IS NULL OR a.occurred_at >= ${f.from}::timestamptz)
        AND (${f.to}::timestamptz IS NULL OR a.occurred_at < ${f.to}::timestamptz)
        AND (${f.after?.at ?? null}::timestamptz IS NULL OR (a.occurred_at, a.id) < (${f.after?.at ?? null}::timestamptz, ${f.after?.id ?? null}::uuid))
      ORDER BY a.occurred_at DESC, a.id DESC
      LIMIT ${f.limit + 1}::int`;
  }
}
