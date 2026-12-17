import { Injectable } from '@nestjs/common';
import type { ConsentRevokedEvent, ConsentRevokedHandler } from '../../access/index.js';
import { InjuryRepository } from '../infra/injury.repository.js';

/**
 * Decisão L-43. Roda na transação da revogação (erro aqui desfaz a revogação). Com `eraseData: true` apaga de verdade as lesões do aluno,
 * seja na revogação seja no pedido de apagamento feito depois (a API chama o tratador de novo). Apagar de novo é inofensivo.
 * Com `eraseData: false` não apaga nada: as linhas ficam guardadas e nenhuma leitura as alcança (o gate nega, e o aluno vê `hiddenByConsent`).
 */
@Injectable()
export class InjuryConsentRevokedHandler implements ConsentRevokedHandler {
  readonly kinds = ['health'] as const;
  constructor(private readonly repo: InjuryRepository) {}

  async onRevoked(e: ConsentRevokedEvent): Promise<void> {
    if (e.eraseData) await this.repo.eraseForAthlete(e.athleteId);
  }
}
