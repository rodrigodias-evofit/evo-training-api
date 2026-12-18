/**
 * Pergunta ao módulo de exportação se a exportação pedida está em andamento para o aluno (HIST-ET-023 cria; a HIST-ET-027 troca a implementação, L-74).
 * `media` não lê a tabela de pedidos de exportação: só esta porta. A ligação padrão é `NoExportContext`, que sempre diz `false`.
 */
export interface ExportContextPort {
  isRunningFor(athleteId: string, exportRequestId: string): Promise<boolean>;
}
export const EXPORT_CONTEXT = Symbol('EXPORT_CONTEXT');

/** Ligação padrão: nenhuma exportação está em andamento. Com ela, `PhotoService.readForOwnExport` responde NOT_FOUND. */
export class NoExportContext implements ExportContextPort {
  isRunningFor(_athleteId: string, _exportRequestId: string): Promise<boolean> {
    void _athleteId;
    void _exportRequestId;
    return Promise.resolve(false);
  }
}
