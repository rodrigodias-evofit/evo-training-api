import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { SideTransaction } from '../../../platform/db/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { AUDIT_ACTIONS, type AuditAction } from '../audit.actions.js';
import { auditMetaSchemas } from '../audit.meta.schema.js';
import { AuditRepository } from '../infra/audit.repository.js';

export interface AuditInput {
  objectType?: string;
  objectId?: string;
  subjectUserId?: string;
  meta?: Record<string, unknown>;
  actor?: { kind: 'user' | 'system' | 'operator'; userId?: string; roles?: string }; // padrão: ator do contexto
}

export class AuditProgramError extends Error {
  readonly code = 'AUDIT_PROGRAM_ERROR';
}

@Injectable()
export class AuditService {
  constructor(
    private readonly db: Db,
    private readonly repo: AuditRepository,
    private readonly side: SideTransaction,
  ) {}

  /** Grava na transação ATUAL (Db.client()). Sem transação aberta, lança erro de programa. */
  async record(action: AuditAction, input: AuditInput = {}): Promise<void> {
    if (!(AUDIT_ACTIONS as readonly string[]).includes(action)) throw new AuditProgramError(`ação desconhecida: ${action}`);
    if (!this.db.hasTransaction()) throw new AuditProgramError('AuditService.record exige transação aberta');
    const parsed = auditMetaSchemas[action].safeParse(input.meta ?? {});
    if (!parsed.success) {
      // só os caminhos dos campos, nunca os valores
      throw new AuditProgramError(`meta inválido para ${action}: ${parsed.error.issues.map((i) => i.path.join('.') || i.code).join(',')}`);
    }
    const ctx = currentContext();
    const roles = ctx?.actor?.roles;
    const ctxRoles = roles ? (['admin', 'coach', 'athlete'] as const).filter((r) => roles[r]).join(',') : undefined;
    const actor = input.actor ?? (ctx?.actor ? { kind: 'user' as const, userId: ctx.actor.userId, roles: ctxRoles } : { kind: 'system' as const });
    await this.repo.insert({
      tenantId: ctx?.tenantId ?? null,
      actorKind: actor.kind,
      actorUserId: actor.userId ?? null,
      actorRoles: actor.roles ?? null,
      action,
      objectType: input.objectType ?? null,
      objectId: input.objectId ?? null,
      subjectUserId: input.subjectUserId ?? null,
      requestId: ctx?.requestId || null,
      meta: parsed.data as Record<string, unknown>,
    });
  }

  /** Abre transação nova (SideTransaction). Só para `authz.denied`: sobrevive ao desfazer da transação principal. */
  recordDenied(input: { rule: string; method: string; route: string; subjectUserId?: string }): Promise<void> {
    const { subjectUserId, ...meta } = input;
    return this.side.run(() => this.record('authz.denied', { meta, subjectUserId }));
  }
}
