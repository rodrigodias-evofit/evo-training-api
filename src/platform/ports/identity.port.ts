import type { Actor } from '../tenancy/index.js';

/**
 * Carrega o ator de um usuário pelo id, na equipe do contexto (HIST-ET-023). Serve às rotas sem token, como o link assinado da foto (rota 90):
 * a guarda do link sabe só o id do usuário e precisa dos papéis para a checagem de acesso. O módulo `identity` implementa.
 * Devolve `null` se o usuário não existe na equipe do contexto ou não está `active`.
 */
export interface ActorLoader {
  load(userId: string): Promise<Actor | null>;
}
export const ACTOR_LOADER = Symbol('ACTOR_LOADER');
