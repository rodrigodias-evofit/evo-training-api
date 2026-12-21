import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { BLOCK_KINDS, FORMAT_CODES, ITEM_LIMITS as L, loadProblems } from '../../../method/index.js';
import {
  CHANGE_CATEGORIES, CHANGE_FIELDS, blockKindSchema, formatParamsSchema, loadKindSchema, ruleCodeSchema, ruleIdSchema, tuple, weekVersionSchema,
} from './dto.js';

// Rotas 51 a 54 (HIST-ET-014). Erro de formato do corpo ou do cabeçalho: 400 VALIDATION_FAILED (o pipe global). Exercício que a equipe não vê: 422.

const dayIndexSchema = z.number().int().min(1).max(7);
const partSchema = z.number().int().min(1).max(2);
const dateSchema = z.iso.date();
const LOAD_KINDS_INPUT = ['none', 'pct_1rm', 'rpe'] as const; // B10: kg novo não se grava; item antigo com kg continua legível

export const itemInputSchema = z.object({
  id: z.uuid().optional(), // item existente, como veio da última leitura; ausente = item novo (origin coach)
  exerciseId: z.uuid(),
  // Faixas de src/method/item-limits.ts: as mesmas que a resposta da IA cumpre no acceptWeekDraft.
  sets: z.number().int().min(L.sets.min).max(L.sets.max).nullable(),
  reps: z.number().int().min(L.reps.min).max(L.reps.max).nullable(),
  perSide: z.boolean(),
  durationSec: z.number().int().min(L.durationSec.min).max(L.durationSec.max).nullable(),
  restSec: z.number().int().min(1).max(3600).nullable().optional(),
  distanceM: z.number().int().min(L.distanceM.min).max(L.distanceM.max).nullable(),
  calories: z.number().int().min(L.calories.min).max(L.calories.max).nullable(),
  loadKind: z.enum(LOAD_KINDS_INPUT),
  loadValue: z.number().min(L.loadValue.min).max(L.loadValue.max).nullable(),
  rpe: z.number().min(L.rpe.min).max(L.rpe.max).nullable(), // passo de 0,5: conferido abaixo
  note: z.string().max(120).nullable(),
  changeKeep: z.boolean().default(false), // true mantém a marca do item `id`; marca pending nunca some por omissão
}).strict().superRefine((it, ctx) => {
  for (const [path, message] of loadProblems(it.loadKind, it.loadValue, it.rpe)) ctx.addIssue({ code: 'custom', path: [path], message });
});
export const blockInputSchema = z.object({
  part: partSchema,
  kind: z.enum(tuple(BLOCK_KINDS)), // BLOCK_KINDS de src/method (L-36)
  title: z.string().max(60).nullable(),
  format: z.enum(tuple(FORMAT_CODES)).nullable(), // FORMAT_CODES de src/method (L-36)
  formatParams: formatParamsSchema.refine((p) => Object.keys(p).length <= 8, 'parâmetros demais'),
  description: z.string().max(200).nullable(),
  items: z.array(itemInputSchema).max(40),
}).strict();
export const dayInputSchema = z.object({
  dayIndex: dayIndexSchema,
  title: z.string().max(40).nullable(),
  parts: partSchema,
  blocks: z.array(blockInputSchema).max(12),
}).strict();

type DaysCarrier = { days?: Array<{ dayIndex: number; blocks: Array<{ items: unknown[] }> }> };
const daysRules = (b: DaysCarrier, ctx: z.RefinementCtx): void => {
  const days = b.days ?? [];
  if (new Set(days.map((d) => d.dayIndex)).size !== days.length) ctx.addIssue({ code: 'custom', path: ['days'], message: 'dayIndex repetido' });
  if (days.reduce((n, d) => n + d.blocks.reduce((m, bl) => m + bl.items.length, 0), 0) > 100) ctx.addIssue({ code: 'custom', path: ['days'], message: 'itens demais' });
};
/** Rota 51: a árvore inteira. */
export const contentBodySchema = z.object({ days: z.array(dayInputSchema).max(7) }).strict().superRefine(daysRules);
/** Rota 52: `days` ausente (ou sem corpo) valida a árvore gravada. */
export const validateWeekRequestSchema = z.object({ days: z.array(dayInputSchema).max(7).optional() }).strict().superRefine(daysRules);

// ---- Respostas ----
export const violationSchema = z.object({
  rule: ruleIdSchema,
  code: ruleCodeSchema,
  severity: z.enum(['error', 'warning']),
  title: z.string(), // titlePt da regra, em RULES do motor
  dayIndex: dayIndexSchema.nullable(),
  itemId: z.uuid().nullable(),
  exerciseName: z.string().nullable(),
  suggestion: z.string().nullable(),
  // Só chaves permitidas por regra; `injuryRegion` do R03 é removida antes de enviar (nunca sai região de lesão).
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]).nullable()),
});
export const rowsPerDaySchema = z.object({ dayIndex: dayIndexSchema, part: partSchema, rows: z.number().int().min(0), max: z.number().int() });
export const validationSchema = z.object({
  errors: z.array(violationSchema),
  warnings: z.array(violationSchema),
  rowsPerDay: z.array(rowsPerDaySchema),
  ok: z.boolean(),
  pendingChangeCount: z.number().int().min(0),
  restrictionConfirmRequired: z.boolean(),
});
export const contentSavedResponseSchema = z.object({ revision: z.number().int().min(2), validation: validationSchema, version: weekVersionSchema });

export const diffValuesSchema = z.object({
  loadKind: loadKindSchema,
  loadValue: z.number().nullable(),
  sets: z.number().int().nullable(),
  reps: z.number().int().nullable(),
  durationSec: z.number().int().nullable(),
  restSec: z.number().int().min(1).max(3600).nullable().optional(),
  distanceM: z.number().int().nullable(),
  calories: z.number().int().nullable(),
});
export const diffItemSchema = z.object({
  itemId: z.uuid().nullable(),
  dayIndex: dayIndexSchema,
  blockKind: blockKindSchema,
  exerciseName: z.string(),
  previousExerciseName: z.string().nullable(),
  category: z.enum(CHANGE_CATEGORIES),
  before: diffValuesSchema.nullable(),
  after: diffValuesSchema.nullable(),
});
const count = z.number().int().min(0);
export const diffCountsSchema = z.object({ up: count, down: count, swapped: count, added: count, removed: count, same: count, format_order: count });
export const diffResponseSchema = z.object({
  previousVersionId: z.uuid().nullable(),
  baseKind: z.enum(['none', 'previous_week', 'previous_version']),
  previousStartDate: dateSchema.nullable(),
  counts: diffCountsSchema,
  items: z.array(diffItemSchema),
  summaryText: z.string().max(2000),
});

export const changeDecisionSchema = z.object({ itemId: z.uuid(), decision: z.enum(['confirm', 'revert']) }).strict();
export const changeDecisionsRequestSchema = z.object({ decisions: z.array(changeDecisionSchema).min(1).max(100) }).strict();
export const pendingChangeSchema = z.object({
  itemId: z.uuid(),
  dayIndex: dayIndexSchema,
  exerciseName: z.string(),
  field: z.enum(CHANGE_FIELDS),
  from: z.number(),
  to: z.number(),
});
export const changeDecisionsResponseSchema = z.object({
  revision: z.number().int().min(2),
  pending: z.array(pendingChangeSchema),
  validation: validationSchema,
  version: weekVersionSchema,
});

export class ContentBodyDto extends createZodDto(contentBodySchema) {}
export class ValidateWeekDto extends createZodDto(validateWeekRequestSchema) {}
export class ChangeDecisionsDto extends createZodDto(changeDecisionsRequestSchema) {}
