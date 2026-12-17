import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { Db } from '../../../platform/db/index.js';
import { ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { mintGrant, type AccessGrant } from '../domain/grant.js';
import { UUID_RE, type AccessReason, type Need } from '../domain/need.js';
import { AthleteLinkRepository } from '../infra/athlete-link.repository.js';

class GateDenied extends Error {}

/** Único código que decide se alguém acessa dado de um aluno. Só ele cria um AccessGrant. */
@Injectable()
export class AccessGate {
  constructor(
    private readonly db: Db,
    private readonly repo: AthleteLinkRepository,
    private readonly audit: AuditService,
  ) {}

  async forAthlete(actor: Actor, athleteIdParam: string, need: Need, why: AccessReason): Promise<AccessGrant> {
    if (need.consent?.length || need.board) throw new Error('GATE_NEED_NOT_AVAILABLE_YET'); // a HIST-ET-010 implementa; até lá, negar
    // Texto que não é UUID vira 404, nunca erro 500 do banco. Vale antes de qualquer consulta.
    if (athleteIdParam !== 'me' && !UUID_RE.test(athleteIdParam)) throw new NotFoundError();
    const athleteId = athleteIdParam === 'me' ? actor.userId : athleteIdParam;
    if (athleteIdParam === 'me' && !actor.roles.athlete) throw new NotFoundError();
    try {
      return await this.db.transaction(async () => {
        // A RLS limita à equipe do token: id de outra equipe, ou que não é aluno, não aparece.
        if (!(await this.repo.athleteExists(athleteId))) throw new NotFoundError();
        const base = { athleteId, tenantId: currentContext()!.tenantId!, actorUserId: actor.userId, consents: [] as const };
        if (actor.roles.athlete && actor.userId === athleteId) return mintGrant({ ...base, kind: 'self' });
        if (actor.roles.coach && (await this.repo.hasActiveLink(athleteId, actor.userId))) return mintGrant({ ...base, kind: 'link' });
        if (actor.roles.admin && need.adminOk) return mintGrant({ ...base, kind: 'team_admin' });
        throw new GateDenied();
      });
    } catch (e) {
      if (e instanceof GateDenied) {
        // Fora da transação: a linha de authz.denied sobrevive à resposta de erro.
        const http = currentContext()?.http ?? { method: '-', route: '-' };
        await this.audit.recordDenied({ rule: `access:${why}`, method: http.method, route: http.route, subjectUserId: athleteId });
        throw new ForbiddenError();
      }
      throw e;
    }
  }
}
