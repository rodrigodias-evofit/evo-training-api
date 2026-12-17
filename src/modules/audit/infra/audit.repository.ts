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
}
