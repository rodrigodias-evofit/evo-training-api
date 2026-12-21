import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { BLOCK_KINDS, FORMAT_CODES, INTENTS, LOAD_KINDS, RULES } from '../../../method/index.js';
import type { ChangeCategory, IntentReason, Phase } from '../../../method/index.js';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';

// Rotas 47, 48, 49, 50, 55 e 58 (HIST-ET-013) e os blocos que as rotas 51 a 54, 56, 57 e 62 reaproveitam.
// Vocabulário: só o de src/method (L-36). Quando o motor exporta a lista, ela é usada aqui; quando o motor só tem o tipo, a lista abaixo
// é conferida contra o motor em dto.contract.spec.ts. Nenhuma rota devolve lesão, região de lesão nem contagem de lesão (L-2, L-57).

export const tuple = <T extends string>(xs: readonly T[]) => xs as unknown as [T, ...T[]];

export const intentSchema = z.enum(tuple(INTENTS));
export const PHASE_CODES = ['readaptacao', 'base', 'progressao', 'pico', 'deload', 'recomeco'] as const satisfies readonly Phase[];
export const phaseSchema = z.enum(PHASE_CODES);
export const blockKindSchema = z.enum(tuple(BLOCK_KINDS));
export const formatSchema = z.enum(tuple(FORMAT_CODES));
export const loadKindSchema = z.enum(tuple(LOAD_KINDS)); // leitura: item antigo pode ter kg
export const VERSION_STATES = ['draft', 'in_review', 'published', 'archived'] as const;
export const versionStateSchema = z.enum(VERSION_STATES);
export const OPEN_STATES = ['draft', 'in_review'] as const;
export const openStateSchema = z.enum(OPEN_STATES);
export const startedFromSchema = z.enum(['previous', 'ai', 'empty']);
export const itemOriginSchema = z.enum(['ai', 'coach']);
export const CHANGE_STATES = ['pending', 'confirmed', 'reverted'] as const;
export const CHANGE_FIELDS = ['pct_1rm', 'rpe'] as const;
export const CHANGE_CATEGORIES = ['up', 'down', 'swapped', 'added', 'removed', 'same', 'format_order'] as const satisfies readonly ChangeCategory[];
export const ruleIdSchema = z.enum(tuple(RULES.map((r) => r.id)));
export const ruleCodeSchema = z.enum(tuple(RULES.map((r) => r.code)));
export const WARNING_IDS = tuple(RULES.filter((r) => r.severity === 'warning').map((r) => r.id));
export const warningIdSchema = z.enum(WARNING_IDS);
// Os quatro motivos do motor (IntentReason sem 'ok') mais a pré-condição de dado do pico (L-56).
export const INTENT_DISABLED_CODES = ['INJURY_ONLY_READAPT', 'ONLY_DELOAD_AFTER_PEAK', 'PEAK_AFTER_PEAK', 'NOT_ALLOWED_FROM_PHASE', 'NO_ONE_RM_FOR_PEAK'] as const satisfies readonly (Exclude<IntentReason, 'ok'> | 'NO_ONE_RM_FOR_PEAK')[];
export const AI_REQUEST_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const;
export const PDF_STATUSES = ['none', 'pending', 'rendering', 'ready', 'qa_failed', 'failed'] as const;
export const PROFILE_FIELD_CODES = ['goal', 'level', 'daysPerWeek', 'minutesPerSession'] as const;

const dayIndexSchema = z.number().int().min(1).max(7);
const partSchema = z.number().int().min(1).max(2);
const dateSchema = z.iso.date();
const instantSchema = z.iso.datetime();

// ---- Parâmetros ----
export const athleteIdParamSchema = z.object({ athleteId: z.uuid() });
export const athleteRefParamSchema = z.object({ athleteId: z.string().min(1).max(64) }); // uuid ou "me"; outro texto vira 404 no gate
export const versionIdParamSchema = z.object({ versionId: z.uuid() });
export const intentOptionsQuerySchema = z.object({ startDate: dateSchema.optional() }); // rota 47
export const listWeeksQuerySchema = z.object({ from: dateSchema.optional(), to: dateSchema.optional(), cursor: cursorSchema.optional(), limit: pageLimitSchema }); // rota 49
/** Cabeçalho If-Match: a revisão como inteiro positivo em texto, sem aspas. */
export const ifMatchHeaderSchema = z.string().regex(/^[1-9][0-9]*$/);
export const emptyBodySchema = z.object({}).strict(); // rotas 55 e 57

// ---- Rota 47 ----
export const intentOptionSchema = z.object({
  intent: intentSchema,
  allowed: z.boolean(),
  disabledReason: z.string().nullable(),
  disabledCode: z.enum(INTENT_DISABLED_CODES).nullable(),
});
export const intentOptionsResponseSchema = z.object({
  startDate: dateSchema,
  today: dateSchema,
  recommended: intentSchema,
  reasons: z.array(z.string()),
  options: z.array(intentOptionSchema).length(7),
  previousPublished: z.object({ weekId: z.uuid(), versionId: z.uuid(), startDate: dateSchema, intent: intentSchema }).nullable(),
  profileMissing: z.array(z.enum(PROFILE_FIELD_CODES)),
  restrictionConfirmRequired: z.boolean(),
});

// ---- Rota 48 ----
export const createWeekRequestSchema = z.object({
  startDate: dateSchema, // qualquer dia da semana; a data escolhida é o dia 1 (L-60)
  intent: intentSchema,
  startedFrom: startedFromSchema,
  restrictionConfirmed: z.boolean().optional(), // L-17
}).strict();
export const createWeekResponseSchema = z.object({ weekId: z.uuid(), versionId: z.uuid(), aiRequestId: z.uuid().nullable() });

// ---- Rota 49 ----
export const weekListItemSchema = z.object({
  weekId: z.uuid(),
  startDate: dateSchema,
  versionId: z.uuid(),
  versionNo: z.number().int().min(1),
  state: versionStateSchema,
  intent: intentSchema,
  publishedAt: instantSchema.nullable(),
  hasOpenDraft: z.boolean(),
  openVersionId: z.uuid().nullable(),
  openState: openStateSchema.nullable(),
});
export const weekListPageSchema = z.object({ items: z.array(weekListItemSchema), nextCursor: z.string().nullable() });

// ---- Rota 50 (visão do treinador; a do aluno está em approve.dto.ts) ----
export const itemChangeSchema = z.object({
  field: z.enum(CHANGE_FIELDS),
  from: z.number(),
  to: z.number(),
  state: z.enum(CHANGE_STATES),
});
export const weekItemSchema = z.object({
  id: z.uuid(),
  position: z.number().int().min(0),
  exerciseId: z.uuid(),
  exerciseName: z.string(),
  exerciseArchived: z.boolean(),
  videoQuery: z.string().nullable(),
  sets: z.number().int().min(1).max(20).nullable(),
  reps: z.number().int().min(1).max(200).nullable(),
  perSide: z.boolean(),
  durationSec: z.number().int().min(1).max(7200).nullable(),
  restSec: z.number().int().min(1).max(3600).nullable().optional(),
  distanceM: z.number().int().min(1).max(100000).nullable(),
  calories: z.number().int().min(1).max(1000).nullable(),
  loadKind: loadKindSchema,
  loadValue: z.number().min(0).max(999).nullable(),
  rpe: z.number().min(1).max(10).nullable(),
  note: z.string().max(120).nullable(),
  origin: itemOriginSchema,
  change: itemChangeSchema.nullable(),
  retestRecommended: z.boolean(),
});
export const formatParamsSchema = z.record(z.string(), z.number().nullable());
export const weekBlockSchema = z.object({
  id: z.uuid(),
  part: partSchema,
  position: z.number().int().min(0),
  kind: blockKindSchema,
  title: z.string().max(60).nullable(),
  format: formatSchema.nullable(),
  formatParams: formatParamsSchema,
  description: z.string().max(200).nullable(),
  items: z.array(weekItemSchema),
});
export const weekDaySchema = z.object({
  dayIndex: dayIndexSchema,
  date: dateSchema,
  title: z.string().max(40).nullable(),
  parts: partSchema,
  blocks: z.array(weekBlockSchema),
});
export const weekGenerationSchema = z.object({
  status: z.enum(AI_REQUEST_STATUSES),
  failureCode: z.string().nullable(),
  finishedAt: instantSchema.nullable(),
});
export const weekPdfStateSchema = z.object({
  status: z.enum(PDF_STATUSES),
  artifactId: z.uuid().nullable(),
  generatedAt: instantSchema.nullable(),
});
export const weekVersionSchema = z.object({
  view: z.literal('coach'),
  versionId: z.uuid(),
  weekId: z.uuid(),
  athleteId: z.uuid(),
  startDate: dateSchema,
  versionNo: z.number().int().min(1),
  state: versionStateSchema,
  intent: intentSchema,
  phase: phaseSchema,
  source: z.enum(['ai', 'manual', 'copy']),
  startedFrom: startedFromSchema,
  methodVersion: z.string(),
  revision: z.number().int().min(1),
  updatedAt: instantSchema,
  createdBy: z.uuid(),
  approvedBy: z.uuid().nullable(),
  approvedByName: z.string().nullable(),
  approvedAt: instantSchema.nullable(),
  publishedAt: instantSchema.nullable(),
  deliveredAt: instantSchema.nullable(),
  changeSummary: z.string().max(2000).nullable(),
  warningsAck: z.array(warningIdSchema),
  restrictionConfirmedAt: instantSchema.nullable(),
  aiRequestId: z.uuid().nullable(),
  generation: weekGenerationSchema.nullable(),
  pdf: weekPdfStateSchema,
  pendingChangeCount: z.number().int().min(0),
  days: z.array(weekDaySchema).max(7),
});

export class AthleteIdParamDto extends createZodDto(athleteIdParamSchema) {}
export class AthleteRefParamDto extends createZodDto(athleteRefParamSchema) {}
export class VersionIdParamDto extends createZodDto(versionIdParamSchema) {}
export class IntentOptionsQueryDto extends createZodDto(intentOptionsQuerySchema) {}
export class ListWeeksQueryDto extends createZodDto(listWeeksQuerySchema) {}
export class CreateWeekDto extends createZodDto(createWeekRequestSchema) {}
export class EmptyBodyDto extends createZodDto(emptyBodySchema) {}
