import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SYNC_REJECTION_CODES } from '../../../platform/sync/sync-entity-handler.js';
import { SYNC_LIMITS } from '../../../platform/sync/sync-rate-limiter.js';
import { SYNC_ACTIONS } from '../../../platform/sync/sync-result.js';

// Rota 64 (HIST-ET-018): `POST /v1/sync/batch`. Só o aluno envia; `athlete_id` e `tenant_id` vêm sempre da sessão, nunca do corpo.
// Quais horas vêm de onde:
//   - Do APARELHO (relógio que pode estar errado): `startedAt`, `finishedAt` e `performedAt` dentro de `data`.
//   - Do SERVIDOR (confiáveis): `receivedAt`, `createdAt`, `seenAt`, `deletedAt` e `generatedAt`.
//   - Hora do aparelho mais de 24 h à frente do relógio do servidor: o servidor a troca pela hora dele e devolve `clamped: true`.
//     23 h à frente fica como veio. Hora atrasada (aparelho com data velha) também fica como veio: o servidor não corrige o passado.
//   - A ordem de "última carga" e a ordem de empate nas listas usam `receivedAt`, nunca a hora do aparelho.

const instant = z.iso.datetime(); // sempre UTC, com Z; frações de segundo são aceitas
const step05 = (v: number | null): boolean => v === null || (v * 2) % 1 === 0;

// ---- Corpo ----
export const syncOpSchema = z.object({
  seq: z.number().int().min(0),
  entity: z.string().min(1).max(30),
  id: z.uuid(),
  rev: z.number().int().min(1),
  deleted: z.boolean(),
  data: z.unknown(),
}).strict();
// Os limites de tamanho (512 KB, 100 operações, lote vazio) são conferidos ANTES deste esquema, com as respostas 413 e 422 do contrato.
// Por isso `ops` não declara mínimo nem máximo aqui: o limite vem de SYNC_LIMITS.
export const syncBatchBodySchema = z.object({ deviceId: z.uuid().optional(), ops: z.array(syncOpSchema) }).strict();

// ---- `data` de cada entidade (validado por `.strict()` no tratador; falha vira rejected/VALIDATION) ----
export const sessionOpDataSchema = z.object({
  weekVersionId: z.uuid(), dayIndex: z.number().int().min(1).max(7), deviceId: z.uuid(),
  startedAt: instant, finishedAt: instant.nullable(),
  effortRpe: z.number().min(1).max(10).nullable().refine(step05, 'passo 0,5'),
  note: z.string().max(500).nullable(),
}).strict();
export const setOpDataSchema = z.object({
  sessionId: z.uuid(), weekItemId: z.uuid().nullable(), exerciseId: z.uuid(), setNo: z.number().int().min(1).max(99),
  loadKg: z.number().min(0).max(999).nullable(), reps: z.number().int().min(0).max(999).nullable(),
  rpe: z.number().min(1).max(10).nullable().refine(step05, 'passo 0,5'),
  done: z.boolean(), performedAt: instant,
}).strict();
export const painAlertOpDataSchema = z.object({ sessionId: z.uuid(), exerciseId: z.uuid(), note: z.string().max(300).nullable() }).strict();

// ---- Resposta 200 ----
export const syncActionSchema = z.enum(SYNC_ACTIONS);
const REJECT_ACTIONS = ['retry', 'retry_after_update', 'retry_after_consent', 'retry_with_new_id', 'give_up'] as const;
const item = { seq: z.number().int().min(0), entity: z.string().min(1).max(30), id: z.uuid() };
const serverRev = z.number().int().min(1);
export const syncAppliedSchema = z.object({
  ...item, result: z.literal('applied'), action: z.literal('remove'), serverRev,
  clamped: z.boolean().optional(), photoDropped: z.boolean().optional(), supersededVersion: z.boolean().optional(),
}).strict();
export const syncDuplicateSchema = z.object({ ...item, result: z.literal('duplicate'), action: z.literal('remove'), serverRev, supersededVersion: z.boolean().optional() }).strict();
export const syncStaleSchema = z.object({ ...item, result: z.literal('stale'), action: z.literal('remove'), serverRev }).strict();
export const syncRejectedSchema = z.object({ ...item, result: z.literal('rejected'), action: z.enum(REJECT_ACTIONS), code: z.enum(SYNC_REJECTION_CODES) }).strict();
export const syncItemResultSchema = z.discriminatedUnion('result', [syncAppliedSchema, syncDuplicateSchema, syncStaleSchema, syncRejectedSchema]);
export const syncBatchResponseSchema = z.object({ results: z.array(syncItemResultSchema) });

// ---- Erros ----
export const BATCH_TOO_LARGE_REASONS = ['ops', 'bytes'] as const;
/** `details[0]` do erro BATCH_TOO_LARGE (413). */
export const batchTooLargeDetailsSchema = z.object({ reason: z.enum(BATCH_TOO_LARGE_REASONS), max: z.number().int().min(1) });
export const batchTooLargeDetails = (reason: (typeof BATCH_TOO_LARGE_REASONS)[number]): z.infer<typeof batchTooLargeDetailsSchema> =>
  ({ reason, max: reason === 'ops' ? SYNC_LIMITS.maxOps : SYNC_LIMITS.maxBodyBytes });

export class SyncBatchBodyDto extends createZodDto(syncBatchBodySchema) {}
