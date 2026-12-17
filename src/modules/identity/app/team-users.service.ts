import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { decodeTimeCursor, encodeTimeCursor } from '../../../platform/http/index.js';
import { SessionRepository } from '../infra/session.repository.js';
import { TeamUserRepository, type TeamUserRow } from '../infra/team-user.repository.js';

const toItem = (r: TeamUserRow) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  roles: { admin: r.is_admin, coach: r.is_coach, athlete: r.is_athlete },
  status: r.status as 'active' | 'disabled',
  lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
});

/** Rotas 17 e 18 (administrador). */
@Injectable()
export class TeamUsersService {
  constructor(
    private readonly db: Db,
    private readonly users: TeamUserRepository,
    private readonly sessions: SessionRepository,
    private readonly audit: AuditService,
  ) {}

  list(query: { role?: 'admin' | 'coach' | 'athlete'; status?: 'active' | 'disabled'; cursor?: string; limit: number }) {
    const cursor = decodeTimeCursor(query.cursor);
    return this.db.transaction(async () => {
      const rows = await this.users.list(query.role, query.status, cursor, query.limit);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: page.map(toItem),
        nextCursor: rows.length > query.limit && last ? encodeTimeCursor(last.created_at, last.id) : null,
      };
    });
  }

  update(userId: string, body: { roles?: { admin?: boolean; coach?: boolean }; status?: 'active' | 'disabled' }) {
    const touchesRoles = body.roles?.admin !== undefined || body.roles?.coach !== undefined;
    if (!touchesRoles && body.status === undefined) throw new AppError('VALIDATION_FAILED', 400);
    return this.db.transaction(async () => {
      // Ordem fixa das travas, a mesma de access/LinkService: 1. administradores ativos, 2. aluno, 3. treinador. Aqui o alvo é o aluno ou o treinador.
      // Trava os administradores ativos ANTES de ler o alvo: duas mudanças simultâneas viram fila e a segunda vê o resultado da primeira.
      const admins = await this.users.lockActiveAdmins();
      const target = await this.users.byIdForUpdate(userId);
      if (!target) throw new AppError('NOT_FOUND', 404);

      if (touchesRoles && target.is_athlete) throw new AppError('ROLE_INVALID', 422); // aluno não muda de papel
      const isAdmin = body.roles?.admin ?? target.is_admin;
      const isCoach = body.roles?.coach ?? target.is_coach;
      if (!target.is_athlete && !isAdmin && !isCoach) throw new AppError('ROLE_INVALID', 422);
      const status = body.status ?? (target.status as 'active' | 'disabled');

      // A equipe precisa de pelo menos um administrador ativo depois da mudança.
      const wasActiveAdmin = admins.includes(target.id);
      const staysActiveAdmin = isAdmin && status === 'active';
      if (wasActiveAdmin && !staysActiveAdmin && admins.length - 1 < 1) throw new AppError('LAST_ADMIN', 409);

      const changed = isAdmin !== target.is_admin || isCoach !== target.is_coach || status !== target.status;
      if (!changed) return toItem(target);
      const row = await this.users.update(target.id, isAdmin, isCoach, status);

      if (isAdmin !== target.is_admin || isCoach !== target.is_coach) {
        await this.audit.record('user.role_change', {
          objectType: 'user',
          objectId: target.id,
          subjectUserId: target.id,
          meta: { isAdmin, isCoach, prevIsAdmin: target.is_admin, prevIsCoach: target.is_coach },
        });
      }
      if (status !== target.status) {
        if (status === 'disabled') await this.sessions.revokeAll(target.id, 'disabled'); // vale na requisição seguinte
        await this.audit.record('user.disable', { objectType: 'user', objectId: target.id, subjectUserId: target.id, meta: { to: status } });
      }
      return toItem(row);
    });
  }
}
