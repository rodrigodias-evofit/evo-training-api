import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { Semaphore } from '../../../platform/crypto/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { OpenTxDuringExternalCall } from '../../../platform/tenancy/index.js';
import { isCommonPassword } from '../domain/common-passwords.js';

export const ARGON2_OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

/** No máximo 2 hashes Argon2 ao mesmo tempo no processo (cada um gasta cerca de 19 MiB). */
const argonSlots = new Semaphore(2);

/**
 * A conta de senha é pesada: nunca roda com transação aberta (segura uma conexão do pool). Vale em produção também.
 * Nome próprio: o `assertNoOpenTx` de platform só avisa em produção; este lança sempre.
 */
function assertNoOpenTxStrict(): void {
  if (currentContext()?.inTx) throw new OpenTxDuringExternalCall();
}

@Injectable()
export class PasswordService {
  async hash(plain: string): Promise<string> {
    assertNoOpenTxStrict();
    return argonSlots.run(() => argon2.hash(plain, ARGON2_OPTIONS));
  }

  /** Hash ilegível ou inválido conta como senha errada. */
  async verify(hash: string, plain: string): Promise<boolean> {
    assertNoOpenTxStrict();
    return argonSlots.run(async () => {
      try {
        return await argon2.verify(hash, plain);
      } catch {
        return false;
      }
    });
  }

  /** De 10 a 128 caracteres e fora da lista de senhas comuns (domain/common-passwords.ts). */
  isStrong(plain: string): boolean {
    return plain.length >= 10 && plain.length <= 128 && !isCommonPassword(plain);
  }

  assertStrong(plain: string): void {
    if (!this.isStrong(plain)) throw new AppError('PASSWORD_WEAK', 422);
  }
}
