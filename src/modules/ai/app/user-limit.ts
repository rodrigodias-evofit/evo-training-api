import { Injectable } from '@nestjs/common';
import { AppError } from '../../../platform/errors/index.js';
import { AiRequestsRepository, type AiKind } from '../infra/ai-requests.repository.js';

export const WINDOW = { week: '1 hour', meal: '1 day' } as const;

/**
 * Limite por usuário, na mesma transação da reserva e antes dela. A trava `pg_advisory_xact_lock` põe os pedidos simultâneos do mesmo
 * usuário em fila: cada um conta as linhas já gravadas pelos anteriores. Só `week` e `meal` têm limite.
 */
@Injectable()
export class UserLimit {
  constructor(private readonly requests: AiRequestsRepository) {}

  async enforce(userId: string, kind: AiKind, limit: number): Promise<void> {
    if (kind !== 'week' && kind !== 'meal') return;
    await this.requests.lockUser(userId);
    const { n, retryAfterSec } = await this.requests.countWindow(userId, kind, WINDOW[kind]);
    if (n >= limit) throw new AppError('AI_USER_LIMIT', 429, [], Math.max(1, retryAfterSec));
  }
}
