import { z } from 'zod';
import type { Db } from '../db/index.js';
import { als } from '../tenancy/context.js';

/**
 * O que um trabalho carrega. Nunca dado de aluno: só identificadores. Campo a mais é recusado.
 * `objectId` é o id do objeto que o trabalho trata (para `ai.week`, o id do pedido de IA).
 */
export const JobPayloadSchema = z.object({ tenantId: z.uuid(), objectId: z.uuid(), requestId: z.string().min(1).max(64) }).strict();
export type JobPayload = z.infer<typeof JobPayloadSchema>;
export type JobHandler = (p: JobPayload) => Promise<void>;

/**
 * Roda cada trabalho com a equipe dele no contexto (a RLS vale) e sem `actor`, porque o ator é só de usuário humano.
 * Quem precisa de autorização de saúde usa `AccessGate.forSystem`.
 */
export function TenantJob(db: Db, handler: JobHandler) {
  return async (jobs: { data: unknown }[]): Promise<void> => {
    for (const j of jobs) {
      const p = JobPayloadSchema.parse(j.data);
      await als.run({ requestId: p.requestId, tenantId: p.tenantId, inTx: false }, () => db.asTenant(p.tenantId, () => handler(p)));
    }
  };
}
