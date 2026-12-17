import type { TxClient } from '../../../platform/db/index.js';
import { tryWrite, type SyncOpResult, type SyncRejectionCode } from '../../../platform/sync/index.js';
import type { LockedRow } from '../infra/training.repository.js';

export const rejected = (code: SyncRejectionCode): SyncOpResult => ({ result: 'rejected', code });

/** Hora do aparelho mais de 24 h à frente do relógio do servidor vira a hora do servidor. 24 h exatas e o passado ficam como vieram. */
const FUTURE_LIMIT_MS = 24 * 3_600_000;

export interface Clamped { iso: string; clamped: boolean }
export function clampFuture(iso: string, now: Date): Clamped {
  return new Date(iso).getTime() - now.getTime() > FUTURE_LIMIT_MS ? { iso: now.toISOString(), clamped: true } : { iso, clamped: false };
}

/**
 * Regras 2 e 3 das regras comuns dos tratadores, na ordem:
 * - linha de outro aluno da mesma equipe: `ID_CONFLICT`;
 * - mesma revisão: `duplicate`; revisão maior no servidor: `stale`;
 * - revisão menor ou ausente: `apply`.
 * A comparação é estrita (`<`): revisão igual nunca sobrescreve.
 */
export type RevDecision = { kind: 'conflict' } | { kind: 'duplicate'; serverRev: number } | { kind: 'stale'; serverRev: number } | { kind: 'apply' };
export function decideRev(existing: LockedRow | null, athleteId: string, rev: number): RevDecision {
  if (!existing) return { kind: 'apply' };
  if (existing.athleteId !== athleteId) return { kind: 'conflict' };
  if (existing.clientRev === rev) return { kind: 'duplicate', serverRev: existing.clientRev };
  if (existing.clientRev > rev) return { kind: 'stale', serverRev: existing.clientRev };
  return { kind: 'apply' };
}

export type WriteOutcome =
  | { kind: 'applied' }
  | { kind: 'duplicate' | 'stale'; serverRev: number }
  | { kind: 'conflict'; pgCode: '23505' | '42501' | null };

/**
 * Grava a operação sem nunca duplicar, também com lotes paralelos.
 * `write` devolve a nova revisão ou `null` (nada foi gravado: outra transação já tinha a mesma revisão ou uma maior).
 * Duas transações que gravam o mesmo id ao mesmo tempo disputam o índice único: o `ON CONFLICT (id)` cobre a chave primária, mas o índice
 * `(tenant_id, id)` e os índices parciais ainda podem devolver 23505 antes de o conflito ser visto. Nos dois casos (`null` ou 23505) a linha que a outra
 * transação deixou é lida de novo e decide: mesma revisão `duplicate`, maior `stale`, menor tenta de novo, de outro aluno `conflict`.
 * 42501 (a RLS esconde uma linha de outra equipe) e 23505 sem linha com este id (outro índice único) voltam como `conflict` com o código.
 */
export async function writeOp(
  tx: Pick<TxClient, '$executeRaw'>, write: () => Promise<number | null>, relock: () => Promise<LockedRow | null>, athleteId: string, rev: number,
): Promise<WriteOutcome> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const w = await tryWrite(tx, write);
    if (w.ok && w.value !== null) return { kind: 'applied' };
    if (!w.ok && w.pgCode === '42501') return { kind: 'conflict', pgCode: '42501' };
    const row = await relock();
    if (row === null) return { kind: 'conflict', pgCode: w.ok ? null : w.pgCode };
    const d = decideRev(row, athleteId, rev);
    if (d.kind === 'duplicate' || d.kind === 'stale') return { kind: d.kind, serverRev: d.serverRev };
    if (d.kind === 'conflict') return { kind: 'conflict', pgCode: w.ok ? null : w.pgCode };
    // a linha que a outra transação deixou tem revisão menor: tenta de novo
  }
  return { kind: 'conflict', pgCode: null };
}
