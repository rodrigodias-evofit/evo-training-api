import { Injectable } from '@nestjs/common';
import type { InjuryRef } from '../../../method/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessGate, ConsentService, type AccessReason } from '../../access/index.js';
import { InjuryService } from '../../athletes/index.js';

/**
 * Lê as lesões do aluno só pelo `AccessGate` e só com a autorização `health` em vigor (L-2, L-41). Sem ela, o servidor desconhece lesão.
 * Nenhum método devolve região, nota ou contagem a quem chama a rota: o resultado só alimenta o motor e o filtro.
 */
@Injectable()
export class HealthContext {
  constructor(
    private readonly gate: AccessGate,
    private readonly consents: ConsentService,
    private readonly injuryService: InjuryService,
  ) {}

  /** Texto antigo conta como autorização faltando. Exige transação. */
  async healthOk(athleteId: string): Promise<boolean> {
    return (await this.consents.missing(athleteId, ['health'])).length === 0;
  }

  /** `healthOk` tem de ser verdadeiro: o gate grava `access.health_read` na transação. */
  async injuriesFor(actor: Actor, athleteId: string, why: Extract<AccessReason, 'week.read' | 'week.write' | 'week.validate' | 'week.approve'>): Promise<InjuryRef[]> {
    const grant = await this.gate.forAthlete(actor, athleteId, { consent: ['health'] }, why);
    return (await this.injuryService.activeRestrictionsForGeneration(grant)).injuries;
  }
}
