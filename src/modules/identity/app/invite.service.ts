import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { newToken } from '../../../platform/crypto/index.js';
import { Db, GateService, isUniqueViolation } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { rolesAreValid, type InviteDto } from '../domain/invite.js';
import { InviteRepository, toInviteDto } from '../infra/invite.repository.js';

export interface CreateInviteInput {
  email: string;
  roles: { isAdmin: boolean; isCoach: boolean; isAthlete: boolean };
  coachId?: string | null;
  createdBy: string | null; // nulo = criado pelo operador (comando team:create)
  /** Convite de aluno: quem confirmou que a pessoa tem 18 anos ou mais, e quando. Nulo nos outros papéis. */
  adultConfirmation?: { by: string; at: Date | null } | null;
}

/** Detalhe do 422 quando o convite de aluno chega sem `adultConfirmed: true`. */
export const ADULT_CONFIRMATION_REQUIRED = { path: 'adultConfirmed', code: 'adult_confirmation_required' } as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new AppError('VALIDATION_FAILED', 400);
  return email;
}

/** Regras de criação de convite. Roda na transação do chamador (abre uma se não houver). Nunca envia e-mail. */
@Injectable()
export class InviteService {
  constructor(
    private readonly db: Db,
    private readonly gate: GateService,
    private readonly invites: InviteRepository,
    private readonly audit: AuditService,
  ) {}

  /** Devolve o convite e o token. O token só vai ao e-mail: nunca a resposta, o log, a auditoria nem o registro de idempotência. */
  create(input: CreateInviteInput, opts: { resend?: boolean } = {}): Promise<{ invite: InviteDto; token: string }> {
    return this.db.transaction(async () => {
      const email = normalizeEmail(input.email);
      const roles = { admin: input.roles.isAdmin, coach: input.roles.isCoach, athlete: input.roles.isAthlete };
      if (!rolesAreValid(roles)) throw new AppError('ROLE_INVALID', 422);
      const coachId = input.coachId ?? null;
      if (coachId !== null && (!roles.athlete || !(await this.invites.isActiveCoach(coachId)))) throw new AppError('ROLE_INVALID', 422);
      // Aluno só entra com a confirmação de 18 anos ou mais de quem convida. O reenvio traz a confirmação do convite antigo.
      const adult = roles.athlete ? (input.adultConfirmation ?? null) : null;
      if (roles.athlete && adult === null) throw new AppError('VALIDATION_FAILED', 422, [ADULT_CONFIRMATION_REQUIRED]);
      // O e-mail é único no sistema inteiro; a resposta nunca diz em qual equipe ele está.
      if (await this.gate.userByEmail(email)) throw new AppError('EMAIL_IN_USE', 409);

      if (opts.resend) await this.invites.revokeOpenByEmail(email);
      else await this.invites.revokeExpiredOpen(email); // convite vencido não bloqueia um novo
      const tenantId = currentContext()?.tenantId;
      if (!tenantId) throw new AppError('INTERNAL', 500);
      const { token, hash } = newToken(tenantId);
      let row;
      try {
        row = await this.invites.insert({ email, roles, coachId, tokenHash: hash, createdBy: input.createdBy, adultConfirmation: adult });
      } catch (e) {
        if (isUniqueViolation(e, 'invites_open_email_uq')) throw new AppError('CONFLICT', 409); // "Já existe um convite aberto; use reenviar."
        throw e;
      }
      await this.audit.record('invite.create', {
        objectType: 'invite',
        objectId: row.id,
        meta: { roles: input.roles, resend: opts.resend === true, ...(adult ? { adultConfirmed: true as const } : {}) },
        ...(input.createdBy === null ? { actor: { kind: 'operator' as const } } : {}),
      });
      return { invite: toInviteDto(row), token };
    });
  }
}
