import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { WeekAccess } from './week-access.js';
import { WeekViews } from './week-views.js';

@Injectable()
export class GetWeek {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly access: WeekAccess,
    private readonly views: WeekViews,
  ) {}

  /** Rota 50. O aluno dono recebe só a versão publicada, no formato dele; o treinador vinculado recebe qualquer estado. Outro: 404. */
  get(actor: Actor, versionId: string) {
    return this.db.transaction(async () => {
      const v = await this.repo.find(versionId);
      if (!v) throw new NotFoundError();
      if (actor.roles.athlete && v.athleteId === actor.userId) {
        if (v.state !== 'published') throw new NotFoundError(); // rascunho, em revisão e arquivada: o aluno nunca vê
        return this.views.athlete(v);
      }
      await this.access.forVersionOf(actor, v.athleteId, 'week.read');
      return this.views.coach(v);
    });
  }
}
