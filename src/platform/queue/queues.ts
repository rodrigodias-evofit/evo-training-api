/** Filas do sistema (pg-boss). `ops.sweep` roda a cada 5 minutos e `ops.retention` uma vez por dia (prazos de guarda). */
export interface QueueSpec {
  /** Trabalhos ao mesmo tempo em cada processo. */
  concurrency: number;
  retryLimit: number;
  retryDelay?: number;
  retryBackoff?: boolean;
  /** Segundos que um trabalho pode ficar em andamento antes de o pg-boss dá-lo por perdido. */
  expireInSeconds?: number;
}

export const QUEUES = {
  // A IA pode levar até AI_TIMEOUT_MS_TOTAL (90 s por padrão). Sem nova tentativa: repetir a chamada cobraria duas vezes.
  'ai.week': { concurrency: 2, retryLimit: 0, expireInSeconds: 240 },
  'ai.meal': { concurrency: 2, retryLimit: 0, expireInSeconds: 240 },
  'pdf.render': { concurrency: 1, retryLimit: 2, retryDelay: 15, retryBackoff: true },
  'privacy.export': { concurrency: 1, retryLimit: 1 },
  'privacy.erase': { concurrency: 1, retryLimit: 1 },
  'media.purge': { concurrency: 1, retryLimit: 2, retryDelay: 5, retryBackoff: true }, // HIST-ET-023: 3 tentativas com espera crescente
  'ops.sweep': { concurrency: 1, retryLimit: 0, expireInSeconds: 600 },
  // Retenção diária: sem nova tentativa (o dia seguinte repete o que faltou); até 1 hora em andamento.
  'ops.retention': { concurrency: 1, retryLimit: 0, expireInSeconds: 3600 },
} as const satisfies Record<string, QueueSpec>;

export type QueueName = keyof typeof QUEUES;

/** Opções que o pg-boss entende (sem `concurrency`, que é nossa). */
export function queueOptions(name: QueueName): Omit<QueueSpec, 'concurrency'> {
  const { concurrency: _ignored, ...rest } = QUEUES[name] as QueueSpec;
  void _ignored;
  return rest;
}
