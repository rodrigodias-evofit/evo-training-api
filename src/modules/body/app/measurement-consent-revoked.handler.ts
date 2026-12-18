import { Injectable } from '@nestjs/common';
import type { ConsentKind, ConsentRevokedEvent, ConsentRevokedHandler } from '../../access/index.js';
import { MeasurementRepository } from '../infra/measurement.repository.js';

/**
 * Revogação de (f) `health_diary` (HIST-ET-025, critério 9), na transação da rota 39. Com `eraseData: false` não faz nada: as medidas ficam
 * guardadas, sem uso, e nada novo é gravado. Com `true`: remove todas as medidas do aluno (e só as dele). Erro aqui desfaz a revogação inteira.
 */
@Injectable()
export class MeasurementConsentRevokedHandler implements ConsentRevokedHandler {
  readonly kinds: readonly ConsentKind[] = ['health_diary'];
  constructor(private readonly repo: MeasurementRepository) {}

  async onRevoked(e: ConsentRevokedEvent): Promise<void> {
    if (!e.eraseData) return;
    await this.repo.removeAll(e.athleteId);
  }
}
