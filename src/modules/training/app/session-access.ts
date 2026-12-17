import { Injectable } from '@nestjs/common';
import { AccessGate } from '../../access/index.js';
import { ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';

/**
 * Quem pode ler as sessões de um aluno: o próprio aluno (também por `me`) e o treinador com vínculo ativo. Sessão e série não são dado de saúde (L-10),
 * então o gate não pede autorização. Qualquer outro caso (sem vínculo, outro aluno, outra equipe, aluno que não existe) é 404 com o mesmo corpo.
 * Exige transação aberta.
 */
@Injectable()
export class SessionAccess {
  constructor(private readonly gate: AccessGate) {}

  async athleteOf(actor: Actor, athleteParam: string): Promise<string> {
    try {
      return (await this.gate.forAthlete(actor, athleteParam, { link: true }, 'athlete.summary')).athleteId;
    } catch (e) {
      if (e instanceof ForbiddenError) throw new NotFoundError();
      throw e;
    }
  }
}
