import { Injectable } from '@nestjs/common';
import type { ConsentKind, ConsentRevokedEvent, ConsentRevokedHandler } from '../../access/index.js';
import { TrainingRepository } from '../infra/training.repository.js';

/**
 * Revogação da autorização `health` (L-43). Com `eraseData: true`, apaga os alertas de dor do aluno na transação da revogação:
 * um erro aqui desfaz a revogação. Com `false`, não faz nada: as linhas ficam sem uso, porque a rota 67 as esconde sem a autorização em vigor.
 */
@Injectable()
export class PainConsentRevokedHandler implements ConsentRevokedHandler {
  readonly kinds: readonly ConsentKind[] = ['health'];
  constructor(private readonly repo: TrainingRepository) {}

  async onRevoked(e: ConsentRevokedEvent): Promise<void> {
    if (e.eraseData) await this.repo.deleteAlertsOf(e.athleteId);
  }
}
