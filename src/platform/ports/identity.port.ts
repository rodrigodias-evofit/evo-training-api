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

/**
 * Confere a senha atual do usuário (HIST-ET-027): argon2id, fora de transação, com tempo parecido para usuário inexistente.
 * `false` para senha errada, usuário inexistente, de outra equipe ou fora de `active`. O módulo `identity` implementa; `privacy` só usa a porta.
 */
export interface PasswordVerifier {
  verify(userId: string, plain: string): Promise<boolean>;
}
export const PASSWORD_VERIFIER = Symbol('PASSWORD_VERIFIER');

/**
 * Ciclo de vida da conta (HIST-ET-027, L-42). O módulo `identity` implementa; `privacy` não importa `identity`.
 * Os métodos de escrita rodam na transação aberta do chamador.
 */
export interface AccountLifecycle {
  /** Rota 8: e-mail novo, já em minúsculas. Revoga as outras sessões do usuário; a sessão `keepSessionId` continua. E-mail de outro usuário: AppError EMAIL_IN_USE (409). */
  changeEmail(userId: string, newEmail: string, keepSessionId: string): Promise<void>;
  updateName(userId: string, name: string): Promise<void>;
  /** Rota 8: só aluno. Menor de 18 anos: AppError AGE_UNDER_18 (422), sem gravar. */
  updateBirthDate(userId: string, birthDate: string): Promise<void>;
  /** A mesma resposta da rota 7 (GET /v1/me). Abre a própria transação. */
  view(actor: Actor): Promise<unknown>;
  /** L-42: `users.status = 'erasing'` e todas as sessões do usuário revogadas. `false` se o usuário não estava `active` nem `disabled`. */
  beginErase(userId: string): Promise<boolean>;
  /** O usuário vira marcador: sem nome, e-mail, senha, nascimento, último acesso nem data de aviso; sessões e reinícios de senha apagados. Repetir não falha. */
  markErased(userId: string): Promise<void>;
}
export const ACCOUNT_LIFECYCLE = Symbol('ACCOUNT_LIFECYCLE');
