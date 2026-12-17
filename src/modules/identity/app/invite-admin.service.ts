import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { decodeCursor, encodeCursor } from '../domain/invite.js';
import { InviteRepository, toInviteDto } from '../infra/invite.repository.js';
import { InviteMailer } from './invite-mailer.js';
import { InviteService } from './invite.service.js';

type Roles = { admin: boolean; coach: boolean; athlete: boolean };

/** Rotas 19 a 22 (administrador). O e-mail sai depois de a transação fechar; falha do envio deixa o convite gravado. */
@Injectable()
export class InviteAdminService {
  constructor(
    private readonly db: Db,
    private readonly invites: InviteRepository,
    private readonly service: InviteService,
    private readonly mailer: InviteMailer,
  ) {}

  async create(actor: Actor, body: { email: string; roles: Roles; coachId?: string }) {
    const { invite, token, teamName } = await this.db.transaction(async () => {
      const r = await this.service.create({
        email: body.email,
        roles: { isAdmin: body.roles.admin, isCoach: body.roles.coach, isAthlete: body.roles.athlete },
        coachId: body.coachId ?? null,
        createdBy: actor.userId,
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
      // O treinador do aluno pode ter sido desativado desde o primeiro convite: o novo convite segue sem vínculo.
      const coachId = old.coach_id && (await this.invites.isActiveCoach(old.coach_id)) ? old.coach_id : null;
      const r = await this.service.create(
        { email: old.email, roles: { isAdmin: old.is_admin, isCoach: old.is_coach, isAthlete: old.is_athlete }, coachId, createdBy: actor.userId },
        { resend: true },
      );
      return { ...r, teamName: (await this.invites.teamName()) ?? '' };
    });
    await this.mailer.send(teamName, invite.email, token);
    return invite;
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
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new AppError('VALIDATION_FAILED', 400);
    return this.db.transaction(async () => {
      const rows = await this.invites.list(query.state, cursor, query.limit);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: page.map(toInviteDto),
        nextCursor: rows.length > query.limit && last ? encodeCursor(last.created_at, last.id) : null,
      };
    });
  }
}
