import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { PasswordVerifier } from '../../../platform/ports/index.js';
import { UserRepository } from '../infra/user.repository.js';
import { PasswordService } from './password.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Hash de uma senha que ninguém usa: o usuário inexistente gasta a mesma conta Argon2 que o existente. */
let dummy: Promise<string> | undefined;

/**
 * Porta PASSWORD_VERIFIER (HIST-ET-027). Lê o hash numa transação curta e faz a conta Argon2 com a transação fechada.
 * Usuário inexistente, de outra equipe (a RLS esconde) ou fora de `active`: `false`, depois da mesma conta.
 */
@Injectable()
export class DbPasswordVerifier implements PasswordVerifier {
  constructor(
    private readonly db: Db,
    private readonly users: UserRepository,
    private readonly passwords: PasswordService,
  ) {}

  async verify(userId: string, plain: string): Promise<boolean> {
    const hash = UUID.test(userId) ? await this.db.transaction(() => this.users.passwordHash(userId)) : null;
    if (!hash || plain.length === 0) {
      await this.passwords.verify(await (dummy ??= this.passwords.hash('senha-que-ninguem-usa-0000')), plain.length ? plain : 'x');
      return false;
    }
    return this.passwords.verify(hash, plain);
  }
}
