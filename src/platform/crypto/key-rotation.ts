import { rewrap, type KeyRing } from './envelope.js';

/** Linha com chave de dado embrulhada (fotos, exportações). */
export interface WrappedKeyRow {
  id: string;
  dek_wrapped: Uint8Array;
  key_version: number;
}

/** Resultado de um lote da rotação. `last` é o maior id visto, para o lote seguinte começar depois dele. */
export interface KeyBatch {
  seen: number;
  done: number;
  failed: number;
  last: string | null;
}

/**
 * Embrulha de novo, com a chave atual do anel, as DEKs das linhas do lote. Só a DEK e a versão mudam; o conteúdo não é decifrado.
 * Linha cuja DEK não abre (versão fora do anel ou dado corrompido) conta em `failed` e fica como está. Nenhuma chave vai para erro.
 * `replace` grava a troca e devolve 1 se a linha ainda tinha a DEK e a versão lidas (0 se mudou no meio do caminho).
 */
export async function rewrapBatch(
  rows: WrappedKeyRow[],
  ring: KeyRing,
  replace: (row: { id: string; oldDek: Buffer; oldVersion: number }, next: { dekWrapped: Buffer; keyVersion: number }) => Promise<number>,
): Promise<KeyBatch> {
  const out: KeyBatch = { seen: rows.length, done: 0, failed: 0, last: rows.length ? rows[rows.length - 1]!.id : null };
  for (const r of rows) {
    const oldDek = Buffer.from(r.dek_wrapped);
    let next: { dekWrapped: Buffer; keyVersion: number };
    try {
      next = rewrap(oldDek, r.key_version, r.id, ring);
    } catch {
      out.failed++;
      continue;
    }
    out.done += await replace({ id: r.id, oldDek, oldVersion: r.key_version }, next);
  }
  return out;
}
