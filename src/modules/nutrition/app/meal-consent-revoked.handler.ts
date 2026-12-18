import { Injectable } from '@nestjs/common';
import type { ConsentKind, ConsentRevokedEvent, ConsentRevokedHandler } from '../../access/index.js';
import { PhotoService } from '../../media/index.js';
import { MealRepository } from '../infra/meal.repository.js';

/**
 * Revogação de (f) `health_diary` (HIST-ET-023, critério 11), na transação da rota 39. Com `eraseData: false` não faz nada: as refeições ficam
 * guardadas, sem uso, e nada novo é gravado. Com `true`: todas as refeições do aluno viram lápide e cada foto de refeição vai para `deleting`.
 * Erro aqui desfaz a revogação inteira.
 */
@Injectable()
export class MealConsentRevokedHandler implements ConsentRevokedHandler {
  readonly kinds: readonly ConsentKind[] = ['health_diary'];
  constructor(
    private readonly repo: MealRepository,
    private readonly photos: PhotoService,
  ) {}

  async onRevoked(e: ConsentRevokedEvent): Promise<void> {
    if (!e.eraseData) return;
    await this.repo.tombstoneAll(e.athleteId);
    for (const id of await this.photos.listIdsForAthlete(e.athleteId, 'meal', ['pending', 'active'])) await this.photos.markDeleting(id);
  }
}
