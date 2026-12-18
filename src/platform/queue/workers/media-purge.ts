import type { JobHandler, JobPayload } from '../tenant-job.js';

/**
 * Trabalhador da fila `media.purge` (HIST-ET-023 cria; a HIST-ET-027 só o estende). `objectId` é o id da foto marcada `deleting`.
 * A plataforma não conhece a tabela de fotos: quem registra o trabalhador (o módulo `media`) entrega a função que apaga o objeto e a linha.
 * Erro da função sobe: o pg-boss repete com espera crescente (3 tentativas, ver `QUEUES`).
 */
export interface MediaPurgeDeps {
  purge(objectId: string): Promise<void>;
}
export function mediaPurgeWorker(deps: MediaPurgeDeps): JobHandler {
  return (p: JobPayload) => deps.purge(p.objectId);
}
