import type { Actor } from '../tenancy/index.js';

// Contrato de sincronização (HIST-ET-018, L-21). Os módulos `training`, `wods`, `nutrition` e `body` registram um tratador por entidade.
// Este arquivo não importa módulo (BR-4). Os nomes abaixo são fixos: as histórias 019, 022, 023 e 025 usam estes nomes.

/** Uma operação como o aparelho a enviou. `seq` e `id` vêm do aparelho; `athlete_id` e `tenant_id` nunca vêm do corpo. */
export interface SyncOp { seq: number; entity: string; id: string; rev: number; deleted: boolean; data: unknown }

export const SYNC_ENTITIES = ['session', 'set', 'pain_alert', 'wod_result', 'meal', 'measurement'] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

/** Motivos de recusa. Cada um tem uma ação fixa para o aparelho (ver `ACTION_BY_REJECTION`). */
export const SYNC_REJECTION_CODES = ['PARENT_MISSING', 'VALIDATION', 'PERMISSION', 'CONSENT_REQUIRED', 'DUPLICATE_RESULT', 'ID_CONFLICT', 'ENTITY_UNSUPPORTED'] as const;
export type SyncRejectionCode = (typeof SYNC_REJECTION_CODES)[number];

/**
 * Resultado de uma operação, como o tratador o devolve.
 * - applied: o servidor gravou. `serverRev` é a revisão que ele tem agora.
 * - duplicate: o servidor já tinha essa revisão (reenvio). Nada mudou.
 * - stale: o servidor tem uma revisão mais nova. Nada mudou.
 * - rejected: o servidor não gravou nada para esta operação.
 * Os campos `clamped`, `photoDropped` e `supersededVersion` só aparecem com o valor `true`.
 */
export type SyncOpResult =
  | { result: 'applied'; serverRev: number; clamped?: boolean; photoDropped?: boolean /* L-69: o tratador descartou uma foto inválida ou apagada e gravou o registro sem ela */; supersededVersion?: boolean }
  | { result: 'duplicate'; serverRev: number; supersededVersion?: boolean }
  | { result: 'stale'; serverRev: number }
  | { result: 'rejected'; code: SyncRejectionCode };

export interface SyncEntityHandler {
  readonly entity: SyncEntity;
  /**
   * O despachante abre a `Db.transaction` curta em volta. Se o resultado for `rejected`, o despachante desfaz a transação:
   * uma operação recusada não deixa linha nenhuma. Erro que o tratador não converte em resultado interrompe o lote com 500.
   */
  apply(op: SyncOp, actor: Actor): Promise<SyncOpResult>;
}
export const SYNC_ENTITY_HANDLER = Symbol('SYNC_ENTITY_HANDLER');
