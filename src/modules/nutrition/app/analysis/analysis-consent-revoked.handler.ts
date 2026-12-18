import { Injectable } from '@nestjs/common';
import type { ConsentKind, ConsentRevokedEvent, ConsentRevokedHandler } from '../../../access/index.js';
import { AnalysisRepository } from '../../infra/analysis.repository.js';
import { OpenRequests } from './open-requests.js';

/**
 * Revogação (HIST-ET-024), na transação da rota 39. Erro aqui desfaz a revogação inteira.
 * - (b) `meal_ai` revogada, com ou sem apagar: as análises `pending` e `ready` do aluno viram `discarded`, sem estimativa.
 *   O trabalho que ainda estiver na fila acha a análise descartada e não chama a IA.
 * - (f) `health_diary` revogada com apagar: as análises das refeições do aluno são apagadas (o pedido de IA aberto é acertado antes).
 */
@Injectable()
export class AnalysisConsentRevokedHandler implements ConsentRevokedHandler {
  readonly kinds: readonly ConsentKind[] = ['meal_ai', 'health_diary'];
  constructor(
    private readonly repo: AnalysisRepository,
    private readonly open: OpenRequests,
  ) {}

  async onRevoked(e: ConsentRevokedEvent): Promise<void> {
    if (e.kind === 'meal_ai') {
      await this.repo.discardOpenForAthlete(e.athleteId);
      return;
    }
    if (e.kind === 'health_diary' && e.eraseData) {
      await this.open.close((await this.repo.pendingRequestsOfAthlete(e.athleteId)).map((r) => r.ai_request_id), 'AI_BAD_REQUEST');
      await this.repo.deleteForAthlete(e.athleteId);
    }
  }
}
