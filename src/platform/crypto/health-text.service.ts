import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/config.schema.js';
import { currentContext } from '../tenancy/context.js';
import { ringFromEnv, type KeyRing } from './envelope.js';
import { healthTextRing, openText, sealText, type HealthTextTable } from './health-text.js';

export const HEALTH_TEXT_RING = Symbol('HEALTH_TEXT_RING');

/** O valor gravado não abre: versão fora do anel, byte trocado ou valor copiado de outra linha. A mensagem nunca traz texto nem chave. */
export class HealthTextUnreadableError extends Error {
  readonly code = 'HEALTH_TEXT_UNREADABLE';
  constructor() {
    super('texto de saúde não abre');
  }
}

/**
 * Cifra e abre o texto livre de saúde de uma linha. A equipe vem do contexto da transação (a mesma que a RLS usa).
 * Só os repositórios das tabelas de `HEALTH_TEXT_FIELDS` e os comandos de operador chamam.
 */
@Injectable()
export class HealthText {
  constructor(@Inject(HEALTH_TEXT_RING) private readonly ring: KeyRing) {}

  get currentVersion(): number {
    return this.ring.current;
  }

  seal(table: HealthTextTable, column: string, id: string, text: string): Buffer {
    return sealText(text, { table, column, tenantId: this.tenant(), id }, this.ring);
  }

  sealOrNull(table: HealthTextTable, column: string, id: string, text: string | null | undefined): Buffer | null {
    return text === null || text === undefined ? null : this.seal(table, column, id, text);
  }

  open(table: HealthTextTable, column: string, id: string, blob: Uint8Array | null | undefined): string | null {
    if (blob === null || blob === undefined) return null;
    try {
      return openText(blob, { table, column, tenantId: this.tenant(), id }, this.ring);
    } catch {
      throw new HealthTextUnreadableError();
    }
  }

  private tenant(): string {
    const t = currentContext()?.tenantId;
    if (!t) throw new Error('TENANT_CONTEXT_MISSING');
    return t;
  }
}

/** Global: o anel do texto de saúde nasce do anel PHOTO_MASTER_KEY (sem a chave, a partida cai, como no módulo de mídia). */
@Global()
@Module({
  providers: [{ provide: HEALTH_TEXT_RING, inject: [ENV], useFactory: (env: Env) => healthTextRing(ringFromEnv(env)) }, HealthText],
  exports: [HEALTH_TEXT_RING, HealthText],
})
export class CryptoModule {}
