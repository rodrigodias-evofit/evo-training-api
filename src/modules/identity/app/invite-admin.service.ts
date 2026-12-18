import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { decodeTimeCursor, encodeTimeCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { InviteRepository, toInviteDto } from '../infra/invite.repository.js';
import { InviteMailer } from './invite-mailer.js';
import { InviteService } from './invite.service.js';

type Roles = { admin: boolean; coach: boolean; athlete: boolean };

/** Limites das rotas 19 e 21: espera entre reenvios do mesmo convite e teto diário de convites mais reenvios por equipe. */
export const INVITE_LIMITS = { resendCooldownSec: 60, perTeamPerDay: 50 } as const;

/**
 * Rotas 19 a 22 (administrador). O e-mail sai depois de a transação fechar; falha do envio deixa o convite gravado.
 * Criar e reenviar contam no teto diário da equipe (429 `INVITE_LIMIT_REACHED`); reenviar o mesmo convite antes de 60 s do último reenvio
 * responde 429 `INVITE_RESEND_TOO_SOON`. O comando do operador (`team:create`, `team:invite-admin`) não passa por aqui.
 */
@Injectable()
export class InviteAdminService {
  constructor(
    private readonly db: Db,
    private readonly invites: InviteRepository,
    private readonly service: InviteService,
    private readonly mailer: InviteMailer,
  ) {}

  async create(actor: Actor, body: { email: string; roles: Roles; coachId?: string; adultConfirmed?: boolean }) {
    const { invite, token, teamName } = await this.db.transaction(async () => {
      await this.assertDailyQuota();
      const r = await this.service.create({
        email: body.email,
        roles: { isAdmin: body.roles.admin, isCoach: body.roles.coach, isAthlete: body.roles.athlete },
        coachId: body.coachId ?? null,
        createdBy: actor.userId,
        // `at: null`: o banco grava now(), a mesma hora da transação.
        adultConfirmation: body.adultConfirmed === true ? { by: actor.userId, at: null } : null,
      });
      return { ...r, teamName: (await this.invites.teamName()) ?? '' };
    });
    await this.mailer.send(teamName, invite.email, token);
    return invite;
  }

  async resend(actor: Actor, inviteId: string) {
    const { invite, token, teamName } = await this.db.transaction(async () => {
      const old = await this.invites.byId(inviteId, true);
      if (!old) throw new AppError('NOT_FOUND', 404);
      if (old.state === 'used') throw new AppError('CONFLICT', 409);
      const wait = await this.invites.resendWaitSec(old.email, INVITE_LIMITS.resendCooldownSec);
      if (wait > 0) throw new AppError('INVITE_RESEND_TOO_SOON', 429, [], wait);
      await this.assertDailyQuota();
      // O treinador do aluno pode ter sido desativado desde o primeiro convite: o novo convite segue sem vínculo.
      const coachId = old.coach_id && (await this.invites.isActiveCoach(old.coach_id)) ? old.coach_id : null;
      const r = await this.service.create(
        {
          email: old.email,
          roles: { isAdmin: old.is_admin, isCoach: old.is_coach, isAthlete: old.is_athlete },
          coachId,
          createdBy: actor.userId,
          // O reenvio não pede a confirmação de novo: copia quem confirmou e quando.
          adultConfirmation: old.adult_confirmed_by ? { by: old.adult_confirmed_by, at: old.adult_confirmed_at } : null,
        },
        { resend: true },
      );
      return { ...r, teamName: (await this.invites.teamName()) ?? '' };
    });
    await this.mailer.send(teamName, invite.email, token);
    return invite;
  }

  /** Na transação aberta. A trava da cota vale até o fim dela: o convite gravado em seguida entra na conta do próximo pedido. */
  private async assertDailyQuota(): Promise<void> {
    const q = await this.invites.lockAndCountLastDay();
    if (q.n >= INVITE_LIMITS.perTeamPerDay) throw new AppError('INVITE_LIMIT_REACHED', 429, [], q.retryAfterSec);
  }

  revoke(inviteId: string): Promise<void> {
    return this.db.transaction(async () => {
      const row = await this.invites.byId(inviteId, true);
      if (!row) throw new AppError('NOT_FOUND', 404);
      if (row.state === 'used') throw new AppError('CONFLICT', 409);
      if (row.revoked_at === null) await this.invites.revoke(inviteId); // já revogado: nada a fazer
    });
  }

  list(query: { state?: 'open' | 'used' | 'revoked' | 'expired'; cursor?: string; limit: number }) {
    const cursor = decodeTimeCursor(query.cursor);
    return this.db.transaction(async () => {
      const rows = await this.invites.list(query.state, cursor, query.limit);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: page.map(toInviteDto),
        nextCursor: rows.length > query.limit && last ? encodeTimeCursor(last.created_at, last.id) : null,
      };
    });
  }
}
