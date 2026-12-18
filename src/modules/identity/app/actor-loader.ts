import { Global, Injectable, Module } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { ACTOR_LOADER, type ActorLoader } from '../../../platform/ports/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ator de um usuário pelo id (HIST-ET-023), para a guarda do link assinado. Só usuário `active` da equipe do contexto (a RLS limita);
 * desativado, em apagamento ou de outra equipe devolve `null`. O ator não tem sessão: `sessionId` marca a origem.
 */
@Injectable()
export class DbActorLoader implements ActorLoader {
  constructor(private readonly db: Db) {}

  async load(userId: string): Promise<Actor | null> {
    if (!UUID.test(userId)) return null;
    return this.db.transaction(async () => {
      const rows = await this.db.client().$queryRaw<{ id: string; is_admin: boolean; is_coach: boolean; is_athlete: boolean }[]>`
        SELECT id, is_admin, is_coach, is_athlete FROM users
        WHERE id = ${userId}::uuid AND tenant_id = app_tenant_id() AND status = 'active'`;
      const u = rows[0];
      return u ? { userId: u.id, sessionId: 'signed-link', roles: { admin: u.is_admin, coach: u.is_coach, athlete: u.is_athlete } } : null;
    });
  }
}

/** Liga a porta ACTOR_LOADER para todo módulo (o módulo `media` não importa `identity`). */
@Global()
@Module({ providers: [{ provide: ACTOR_LOADER, useClass: DbActorLoader }], exports: [ACTOR_LOADER] })
export class ActorLoaderModule {}
