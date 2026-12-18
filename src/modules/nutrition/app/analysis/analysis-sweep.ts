import { Injectable } from '@nestjs/common';
import { Db } from '../../../../platform/db/index.js';
import { AnalysisRepository } from '../../infra/analysis.repository.js';
import { OpenRequests } from './open-requests.js';

/** Análise `pending` há mais que isto ficou parada (o trabalho `ai.meal` não tem nova tentativa). */
export const STALE_ANALYSIS_MINUTES = 5;

/**
 * Varredura da análise parada (achado 10), registrada no `SweepRegistry` como `nutrition.analysis`. O corredor a chama no contexto de cada
 * equipe (L-72). Sem ela, o índice `meal_analyses_one_open` impediria outra análise da refeição para sempre. O pedido de IA é acertado uma
 * vez só: na fila, sem custo; em andamento, cobra a reserva (L-102); já fechado (pela varredura geral, por exemplo), não muda.
 */
@Injectable()
export class AnalysisSweep {
  constructor(
    private readonly db: Db,
    private readonly repo: AnalysisRepository,
    private readonly open: OpenRequests,
  ) {}

  run(): Promise<number> {
    return this.db.transaction(async () => {
      const rows = await this.repo.failStale(STALE_ANALYSIS_MINUTES);
      await this.open.close(rows.map((r) => r.ai_request_id), 'AI_TIMEOUT');
      return rows.length;
    });
  }
}
