import type { PgBoss } from 'pg-boss';
import type { TxClient } from '../db/index.js';
import { JobPayloadSchema, type JobPayload } from './tenant-job.js';
import type { QueueName } from './queues.js';

/**
 * Põe o trabalho na fila DENTRO da transação do chamador: se a transação desfaz, o trabalho some junto.
 * Este é o único uso permitido de `$queryRawUnsafe`: o pg-boss monta o SQL e só pede um executor.
 */
export async function enqueueInTx(boss: PgBoss, tx: TxClient, queue: QueueName, payload: JobPayload): Promise<void> {
  const data = JobPayloadSchema.parse(payload); // campo a mais não entra na fila
  const id = await boss.send(queue, data, {
    db: { executeSql: async (text: string, values: unknown[] = []) => ({ rows: (await tx.$queryRawUnsafe(text, ...values)) as unknown[] }) },
  });
  if (id === null) throw new Error('QUEUE_SEND_REFUSED');
}
