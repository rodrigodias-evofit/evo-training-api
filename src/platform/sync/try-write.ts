import type { TxClient } from '../db/index.js';
import { dbErrorText } from '../db/index.js';

export type TryWriteResult<T> = { ok: true; value: T } | { ok: false; pgCode: '23505' | '42501' };

const CONFLICT_CODES = ['23505', '42501'] as const;

/** Lê o código do Postgres do erro do Prisma ou do `pg`. O Prisma embrulha o código em lugares diferentes; P2002 é a violação de unicidade dele. */
export function pgCodeOf(e: unknown): string | null {
  const err = e as { code?: unknown; meta?: { code?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown } } }; cause?: { originalCode?: unknown; code?: unknown } } | null;
  const candidates = [err?.code, err?.meta?.code, err?.meta?.driverAdapterError?.cause?.originalCode, err?.cause?.originalCode, err?.cause?.code];
  for (const c of candidates) if (typeof c === 'string' && (CONFLICT_CODES as readonly string[]).includes(c)) return c;
  if (err?.code === 'P2002') return '23505';
  const text = dbErrorText(e);
  const m = /\b(23505|42501)\b/.exec(text);
  return m ? m[1]! : null;
}

/** 42501 também é o código de falta de GRANT. Isso é defeito nosso, não conflito de id: se virasse `ID_CONFLICT`, o aparelho trocaria o id sem fim. */
const isMissingGrant = (e: unknown): boolean => /permission denied/i.test(dbErrorText(e));

/**
 * Ponto de salvamento dentro da transação da operação. Conflito de id (23505) e linha de outra equipe escondida pela RLS (42501)
 * viram `{ ok: false }` sem estragar a transação; o tratador converte em `rejected/ID_CONFLICT` (ou `DUPLICATE_RESULT` no índice único das séries).
 * Qualquer outro erro sobe depois de voltar ao ponto de salvamento.
 */
export async function tryWrite<T>(tx: Pick<TxClient, '$executeRaw'>, fn: () => Promise<T>): Promise<TryWriteResult<T>> {
  await tx.$executeRaw`SAVEPOINT evo_op`;
  try {
    const value = await fn();
    await tx.$executeRaw`RELEASE SAVEPOINT evo_op`;
    return { ok: true, value };
  } catch (e) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT evo_op`;
    const code = pgCodeOf(e);
    if (code === '23505' || (code === '42501' && !isMissingGrant(e))) return { ok: false, pgCode: code };
    throw e;
  }
}
