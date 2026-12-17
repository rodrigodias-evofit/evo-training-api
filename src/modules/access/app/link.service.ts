import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { Db, isUniqueViolation } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AthleteLinkRepository, type LinkRow } from '../infra/athlete-link.repository.js';

export const toLinkDto = (l: LinkRow) => ({
  id: l.id,
  athleteId: l.athlete_id,
  coachId: l.coach_id,
  startedAt: l.created_at.toISOString(),
  endedAt: null,
});

/**
 * ORDEM DAS TRAVAS (igual em todos os fluxos que mexem em usuário ou vínculo, para não haver impasse):
 *   1. administradores ativos (por id)  2. o aluno  3. o treinador.
 * `TeamUsersService.update` trava os administradores e depois o alvo (aluno ou treinador); `LinkService.change` e
 * `LinkOnInviteAccepted` travam nesta ordem. Nunca trave o aluno antes dos administradores, nem o treinador antes do aluno.
 * Com a linha do treinador travada, uma desativação simultânea já foi confirmada ou espera: o vínculo nunca liga aluno a treinador inativo.
 */
@Injectable()
export class LinkService {
  constructor(
    private readonly db: Db,
    private readonly repo: AthleteLinkRepository,
    private readonly audit: AuditService,
  ) {}

  /** Devolve o vínculo ativo. O mesmo treinador de novo devolve o vínculo atual sem gravar nada e sem auditoria. */
  change(athleteId: string, coachId: string, actor: Actor) {
    return this.db.transaction(async () => {
      await this.repo.lockActiveAdmins(); // 1
      if (!(await this.repo.lockAthlete(athleteId))) throw new NotFoundError(); // 2
      if (!(await this.repo.lockCoach(coachId))) throw new AppError('ROLE_INVALID', 422); // 3 (inclui id de outra equipe: a RLS não o mostra)
      const current = await this.repo.activeLink(athleteId);
      if (current && current.coach_id === coachId) return toLinkDto(current);
      await this.repo.endActive(athleteId);
      let created: LinkRow;
      try {
        created = await this.repo.insert(athleteId, coachId, actor.userId);
      } catch (e) {
        if (isUniqueViolation(e, 'athlete_links_one_active_uq')) throw new AppError('CONFLICT', 409); // "Outra troca aconteceu ao mesmo tempo."
        throw e;
      }
      await this.audit.record('link.change', {
        objectType: 'athlete_link',
        objectId: created.id,
        subjectUserId: athleteId,
        meta: { fromCoachId: current?.coach_id ?? null, toCoachId: coachId },
      });
      return toLinkDto(created);
    });
  }
}
