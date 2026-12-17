import { Injectable } from '@nestjs/common';
import { Clock, SystemClock } from '../clock/index.js';

/** Limites do envio em lote (HIST-ET-018). O corpo e a quantidade são conferidos ANTES do Zod; o ritmo, depois de saber quem enviou. */
export const SYNC_LIMITS = {
  /** Corpo do pedido: 512 KB. Acima disso: 413 BATCH_TOO_LARGE. */
  maxBodyBytes: 524_288,
  /** Operações por lote. Acima disso: 413 BATCH_TOO_LARGE. Lote vazio: 422 VALIDATION_FAILED. */
  maxOps: 100,
  /** Lotes por usuário na janela. O 31º recebe 429 RATE_LIMITED com retryAfterSec. */
  maxBatches: 30,
  windowMs: 60_000,
} as const;

export type BatchSizeProblem = { problem: 'too_many_ops' | 'too_many_bytes' } | { problem: 'empty' } | null;

/** `bodyBytes` é o tamanho do corpo em bytes; `opsCount` é `ops.length` do corpo já lido. Primeiro o tamanho, depois a quantidade, depois o vazio. */
export function checkBatchSize(bodyBytes: number, opsCount: number): BatchSizeProblem {
  if (bodyBytes > SYNC_LIMITS.maxBodyBytes) return { problem: 'too_many_bytes' };
  if (opsCount > SYNC_LIMITS.maxOps) return { problem: 'too_many_ops' };
  if (opsCount < 1) return { problem: 'empty' };
  return null;
}

export type RateDecision = { ok: true } | { ok: false; retryAfterSec: number };

/**
 * Janela deslizante em memória, por `userId`. Vale para uma instância da API: com duas instâncias o limite efetivo dobra (limitação registrada).
 * Só o lote aceito entra na janela: um lote recusado com 429 não prolonga a espera.
 */
@Injectable()
export class SyncRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;
  constructor(private readonly clock: Clock = new SystemClock()) {}

  take(userId: string): RateDecision {
    const now = this.clock.now().getTime();
    this.sweep(now);
    const live = (this.hits.get(userId) ?? []).filter((t) => now - t < SYNC_LIMITS.windowMs);
    if (live.length >= SYNC_LIMITS.maxBatches) {
      this.hits.set(userId, live);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((live[0]! + SYNC_LIMITS.windowMs - now) / 1000)) };
    }
    live.push(now);
    this.hits.set(userId, live);
    return { ok: true };
  }

  /** Apaga quem não envia há mais de uma janela, para a memória não crescer com o número de usuários. */
  private sweep(now: number): void {
    if (now - this.lastSweep < SYNC_LIMITS.windowMs) return;
    this.lastSweep = now;
    for (const [user, times] of this.hits) if (times.every((t) => now - t >= SYNC_LIMITS.windowMs)) this.hits.delete(user);
  }
}
