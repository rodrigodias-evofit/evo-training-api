import { Injectable } from '@nestjs/common';
import { AccessGate } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';
import { ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { TrainingRepository } from '../infra/training.repository.js';

@Injectable()
export class MarkPainSeen {
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
    private readonly gate: AccessGate,
  ) {}

  /**
   * Rota 68. Alerta inexistente, de outra equipe ou de aluno sem vínculo ativo com o treinador: 404 com o mesmo corpo.
   * O gate roda com o aluno do alerta em toda chamada, inclusive nas repetidas: sem a autorização em vigor, `CONSENT_REQUIRED`.
   * Grava `seen_at` e `seen_by` só na primeira chamada.
   */
  mark(actor: Actor, alertId: string): Promise<void> {
    return this.db.transaction(async () => {
      const alert = await this.repo.findAlert(alertId);
      if (!alert) throw new NotFoundError();
      try {
        await this.gate.forAthlete(actor, alert.athleteId, { consent: ['health'] }, 'health.write');
      } catch (e) {
        if (e instanceof ForbiddenError) throw new NotFoundError();
        throw e;
      }
      await this.repo.markSeen(alertId, actor.userId);
    });
  }
}
