import type { SyncOp, SyncOpResult, SyncRejectionCode } from './sync-entity-handler.js';

/**
 * O que o aparelho faz com o item da fila depois da resposta. O servidor calcula a ação a partir do resultado; o aparelho não adivinha.
 * - remove: o item sai da fila (o servidor aplicou, já tinha ou tem uma revisão mais nova).
 * - retry: o item continua na fila e vai de novo no próximo envio. O aparelho conta as respostas seguidas e desiste no limite dele (HIST-ET-019: 10).
 * - retry_after_update: o servidor ainda não conhece a entidade. O item fica na fila sem contar tentativa e nunca é descartado.
 * - retry_after_consent: falta a autorização do aluno. O item fica retido, sem enviar, até o pacote sem internet mostrar a autorização vigente.
 * - retry_with_new_id: o id já pertence a outro registro. O aparelho troca o id (e os filhos que apontam para ele) e envia de novo.
 * - give_up: recusa definitiva. Reenviar o mesmo item nunca será aceito. O aparelho mostra "precisa de atenção" e guarda o valor local.
 */
export const SYNC_ACTIONS = ['remove', 'retry', 'retry_after_update', 'retry_after_consent', 'retry_with_new_id', 'give_up'] as const;
export type SyncAction = (typeof SYNC_ACTIONS)[number];

export const ACTION_BY_REJECTION: Readonly<Record<SyncRejectionCode, SyncAction>> = {
  PARENT_MISSING: 'retry',
  ENTITY_UNSUPPORTED: 'retry_after_update',
  CONSENT_REQUIRED: 'retry_after_consent',
  ID_CONFLICT: 'retry_with_new_id',
  VALIDATION: 'give_up',
  PERMISSION: 'give_up',
  DUPLICATE_RESULT: 'give_up',
};

/** Item da resposta de `POST /v1/sync/batch`: identifica a operação, traz o resultado do tratador e a ação para o aparelho. */
export type SyncItemResult = Pick<SyncOp, 'seq' | 'entity' | 'id'> & SyncOpResult & { action: SyncAction };

export const actionOf = (r: SyncOpResult): SyncAction => (r.result === 'rejected' ? ACTION_BY_REJECTION[r.code] : 'remove');
