import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { PASSWORD_VERIFIER, type PasswordVerifier } from '../../../platform/ports/index.js';

const WINDOW_MS = 15 * 60_000;
const LIMIT = 5;

/**
 * Limite de senha das rotas 8, 99 e 101 (HIST-ET-027): um contador por usuário, em memória do processo, janela de 15 minutos.
 * A 5ª senha errada na janela e as seguintes respondem 429 com Retry-After até o fim da janela, mesmo com a senha certa.
 * Senha certa fora do bloqueio zera o contador. Reiniciar o processo zera tudo (limite aceito, anotado em RELEASES.md).
 * A senha nunca vai para registro nem para erro.
 */
@Injectable()
export class PasswordThrottle {
  private readonly fails = new Map<string, number[]>();

  constructor(
    private readonly clock: Clock,
    @Inject(PASSWORD_VERIFIER) private readonly verifier: PasswordVerifier,
  ) {}

  /** Confere a senha fora de transação. Errada: 422 PASSWORD_INVALID (ou 429 a partir da 5ª). */
  async check(userId: string, plain: string | undefined): Promise<void> {
    this.assertOpen(userId);
    const ok = plain !== undefined && plain.length > 0 && (await this.verifier.verify(userId, plain));
    if (ok) {
      this.fails.delete(userId);
      return;
    }
    const list = this.recent(userId);
    list.push(this.clock.now().getTime());
    this.fails.set(userId, list);
    this.assertOpen(userId);
    throw new AppError('PASSWORD_INVALID', 422);
  }

  private recent(userId: string): number[] {
    const now = this.clock.now().getTime();
    return (this.fails.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  }

  private assertOpen(userId: string): void {
    const list = this.recent(userId);
    if (list.length < LIMIT) return;
    const retry = Math.max(1, Math.ceil((list[0]! + WINDOW_MS - this.clock.now().getTime()) / 1000));
    throw new AppError('RATE_LIMITED', 429, [], retry);
  }
}
