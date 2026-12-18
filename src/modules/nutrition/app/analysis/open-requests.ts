import { Injectable } from '@nestjs/common';
import { AiRequestService, type AiFailureCode } from '../../../ai/index.js';

/**
 * Acerta o pedido de IA de uma análise que vai sumir ou parar (apagamento de foto, revogação com apagamento, varredura).
 * Sem isso o pedido prenderia a reserva até a varredura geral. Na fila (`queued`) a chamada não saiu: custo 0.
 * Em andamento (`running`) a chamada pode ter saído: cobra a reserva (L-102). Pedido já fechado não muda (o acerto é idempotente).
 */
@Injectable()
export class OpenRequests {
  constructor(private readonly aiRequests: AiRequestService) {}

  async close(ids: string[], code: AiFailureCode): Promise<void> {
    const st = await this.aiRequests.statuses([...new Set(ids)]);
    for (const [id, s] of st) {
      if (s.status === 'queued') await this.aiRequests.settle(id, { ok: false, failureCode: code });
      else if (s.status === 'running') await this.aiRequests.settleSent(id, code);
    }
  }

  /** Só os que ainda estão na fila. Um pedido em andamento é de outro trabalhador, que o acerta no fim. */
  async closeQueued(ids: string[]): Promise<void> {
    const st = await this.aiRequests.statuses([...new Set(ids)]);
    for (const [id, s] of st) if (s.status === 'queued') await this.aiRequests.settle(id, { ok: false, failureCode: 'AI_BAD_REQUEST' });
  }
}
