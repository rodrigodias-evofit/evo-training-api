import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { hmacEmail } from '../../../platform/crypto/index.js';
import { GateService } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { PASSWORD_VERIFIER, type PasswordVerifier } from '../../../platform/ports/index.js';

const LIMIT = 5;

/**
 * Limite de senha das rotas 8, 99 e 101 (HIST-ET-027, L-46): um contador por usuário, gravado no banco (`login_throttle`, chave HMAC própria).
 * Vale depois de reiniciar o processo e com mais de uma instância. A 5ª senha errada e as seguintes respondem 429 com Retry-After
 * por 15 minutos, mesmo com a senha certa. A contagem recomeça quando a última falha tem mais de 15 minutos (mesma regra do login, L-82).
 * Senha certa fora do bloqueio zera o contador. A senha nunca vai para registro nem para erro; o id do usuário só entra no HMAC.
 */
@Injectable()
export class PasswordThrottle {
  constructor(
    private readonly clock: Clock,
    @Inject(PASSWORD_VERIFIER) private readonly verifier: PasswordVerifier,
    private readonly gate: GateService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Confere a senha fora de transação. Errada: 422 PASSWORD_INVALID (ou 429 a partir da 5ª). */
  async check(userId: string, plain: string | undefined): Promise<void> {
    const key = hmacEmail(`privacidade:${userId}`, this.env.AUTH_HMAC_KEY);
    const at = this.clock.now();
    const locked = await this.gate.throttleRemainingSec(key, at);
    if (locked > 0) throw new AppError('RATE_LIMITED', 429, [], locked);
    const ok = plain !== undefined && plain.length > 0 && (await this.verifier.verify(userId, plain));
    if (ok) {
      await this.gate.throttleReset(key, at);
      return;
    }
    const f = await this.gate.throttleFail(key, LIMIT, at);
    if (f.lockedSec > 0) throw new AppError('RATE_LIMITED', 429, [], f.lockedSec);
    throw new AppError('PASSWORD_INVALID', 422);
  }
}
