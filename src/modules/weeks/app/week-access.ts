import { Injectable } from '@nestjs/common';
import { AccessGate, type AccessGrant, type AccessReason } from '../../access/index.js';
import { ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';

/** Acesso às semanas pelo `AccessGate`. Nunca lê dado de saúde: a lesão só entra pelo gate com a autorização, dentro dos casos de uso. */
@Injectable()
export class WeekAccess {
  constructor(private readonly gate: AccessGate) {}

  /** Rotas por aluno: o gate decide (treinador vinculado; o próprio aluno quando `allowSelf`). */
  forAthlete(actor: Actor, athleteId: string, why: AccessReason): Promise<AccessGrant> {
    return this.gate.forAthlete(actor, athleteId, {}, why);
  }

  /**
   * Rotas por versão: quem não tem vínculo recebe 404, igual a uma versão que não existe. O id da versão não revela que ela existe.
   * Lançar `ForbiddenError` do gate vira `NotFoundError` só aqui.
   */
  async forVersionOf(actor: Actor, athleteId: string, why: AccessReason): Promise<AccessGrant> {
    try {
      return await this.gate.forAthlete(actor, athleteId, {}, why);
    } catch (e) {
      if (e instanceof ForbiddenError) throw new NotFoundError();
      throw e;
    }
  }
}
