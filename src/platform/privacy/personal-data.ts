/**
 * Participante de dados pessoais (HIST-ET-027, L-42). Cada módulo que guarda dado de aluno registra um, no `onModuleInit`,
 * com `PersonalDataRegistry.register(...)` (L-27). O módulo `privacy` lê todos do registro para exportar e para apagar a conta.
 * Nenhum participante grava em registro de log nome, e-mail, texto livre, senha, link ou conteúdo de foto.
 */
export type ExportEntry =
  | { path: string; json: unknown } // vira dados/<path>.json (pt-BR, UTF-8)
  | { kind: 'file'; path: string; read: () => Promise<Buffer> }; // vira fotos/<path> (bytes já decifrados)

export interface EraseContext {
  /** Grava ids na coluna deletion_requests.cleanup (mesma transação, sem repetir valor). kind livre: 'photos', 'pdfKeys', 'objects', 'exportKeys'. Só ids e chaves de arquivo. */
  remember(kind: string, values: readonly string[]): Promise<void>;
}

export type ErasePhase = 'health' | 'rest';

export interface PersonalDataParticipant {
  /** Nome do módulo dono. */
  readonly module: string;
  /** Tabelas que o participante exporta e apaga (todas ou parte das linhas do aluno). */
  readonly tables: readonly string[];
  /** Tabelas que ficam de propósito depois do apagamento, só com ids e datas (L-8). */
  readonly keeps: readonly string[];
  /** Menor primeiro; filhos antes de pais; único por participante. */
  readonly order: number;
  /** L-67: recebe o id da exportação. Sem cursor aberto fora da transação: lê em transações curtas. */
  export(athleteId: string, ctx: { exportRequestId: string }): AsyncIterable<ExportEntry>;
  /** Roda dentro de uma transação aberta pelo orquestrador. Repetir não falha. */
  erase(athleteId: string, phase: ErasePhase, ctx: EraseContext): Promise<void>;
  /** Depois de todas as fases, fora de transação: arquivos. `cleanup` vem de deletion_requests.cleanup. Repetir não falha. */
  finalize?(athleteId: string, cleanup: Readonly<Record<string, readonly string[]>>): Promise<void>;
}

/** Só para injetar participante falso em teste; em produção use PersonalDataRegistry.register. */
export const PERSONAL_DATA_PARTICIPANT = Symbol('PERSONAL_DATA_PARTICIPANT');

/** Lê uma lista em páginas curtas por id (cada página na própria transação curta do chamador). */
export async function readPaged<T extends { id: string }>(page: (afterId: string | null, limit: number) => Promise<T[]>, limit = 500): Promise<T[]> {
  const out: T[] = [];
  let after: string | null = null;
  for (;;) {
    const rows = await page(after, limit);
    out.push(...rows);
    if (rows.length < limit) return out;
    after = rows[rows.length - 1]!.id;
  }
}
