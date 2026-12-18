import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';

// Rotas 84 e 85 (HIST-ET-023), rotas 86 e 87 (HIST-ET-024) e a entidade `meal` da sincronização (rota 64).
// Refeição é dado de saúde (L-3). Marcas: 84 e 85 @HealthRoute('health', 'health_diary'); 86 e 87 @HealthRoute('meal_ai', 'health_diary').
// O próprio aluno lê com `health_diary` em vigor; o treinador vinculado, com `health` e `health_diary` em vigor (texto vigente, L-41).
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; meal.contract.spec.ts confere que os dois dizem o mesmo.

const instant = z.iso.datetime();
const dateSchema = z.iso.date();
const kcal = z.number().int().min(0).max(10000);
const grams = z.number().min(0).max(1000);

export const MEAL_KINDS = ['breakfast', 'lunch', 'dinner', 'snack', 'other'] as const;
export const mealKindSchema = z.enum(MEAL_KINDS);
export const MEAL_ANALYSIS_STATUSES = ['pending', 'ready', 'failed', 'confirmed', 'discarded'] as const;

// ---- Parâmetros ----
export const athleteRefParamSchema = z.object({ athleteId: z.string().min(1).max(64) }); // uuid ou "me" (só o aluno); outro texto vira 404
export const mealIdParamSchema = z.object({ mealId: z.uuid() });
/** Rota 84. `from` e `to` são dias no fuso da equipe, inclusive, aplicados ao dia de `eatenAt`. `from` depois de `to`: 422. */
export const listMealsQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  mealId: z.uuid().optional(),
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});
/** Rota 85. */
export const mealSummaryQuerySchema = z.object({ date: dateSchema });

// ---- Respostas das rotas 84, 85 e 87 ----
export const mealAnalysisFoodSchema = z.object({ name: z.string().min(1).max(80), portion: z.string().min(1).max(60), kcal: z.number().int().min(0).max(5000) });
/** Estimativa da IA (HIST-ET-024). Só o próprio aluno a recebe; para o treinador `analysis` é sempre nulo. */
export const mealAnalysisSchema = z.object({
  id: z.uuid(),
  status: z.enum(MEAL_ANALYSIS_STATUSES),
  foods: z.array(mealAnalysisFoodSchema).nullable(),
  kcalEst: kcal.nullable(),
  proteinEst: grams.nullable(),
  carbsEst: grams.nullable(),
  fatEst: grams.nullable(),
  marginPct: z.number().int().min(5).max(100).nullable(),
  disclaimerCode: z.enum(['ESTIMATE_CHECK_BEFORE_SAVE']).nullable(),
  failureCode: z.string().max(40).nullable(),
});
export const mealSchema = z.object({
  id: z.uuid(),
  eatenAt: instant,
  kind: mealKindSchema,
  description: z.string().max(500),
  kcal: kcal.nullable(),
  proteinG: grams.nullable(),
  carbsG: grams.nullable(),
  fatG: grams.nullable(),
  confirmed: z.boolean(),
  source: z.enum(['manual', 'ai']),
  photoId: z.uuid().nullable(),
  rev: z.number().int().min(1),
  analysis: mealAnalysisSchema.nullable(),
});
export const mealsPageSchema = z.object({ items: z.array(mealSchema), nextCursor: z.string().nullable() });
export const mealSummarySchema = z.object({
  date: dateSchema,
  timezone: z.string(),
  totals: z.object({ kcal: z.number().int().min(0), proteinG: z.number().min(0), carbsG: z.number().min(0), fatG: z.number().min(0) }),
  confirmedCount: z.number().int().min(0),
  withoutValueCount: z.number().int().min(0),
  items: z.array(mealSchema),
});

// ---- Rotas 86 e 87 (HIST-ET-024) ----
/** Rota 86: sem corpo, ou corpo vazio (`{}`). Campo a mais: 400. */
export const requestMealAnalysisBodySchema = z.preprocess((v) => v ?? {}, z.object({}).strict());
export const requestMealAnalysisResponseSchema = z.object({ aiRequestId: z.uuid(), analysisId: z.uuid() });
/** Rota 87. Os valores podem ter sido corrigidos pelo aluno; `description` ausente mantém a descrição. */
export const confirmMealAnalysisRequestSchema = z.object({
  kcal,
  proteinG: grams,
  carbsG: grams,
  fatG: grams,
  description: z.string().min(1).max(500).optional(),
}).strict();

// ---- Entidade `meal` da sincronização (rota 64) ----
/** `data` da operação `meal`. Campo a mais ou tipo errado: rejected VALIDATION. Gravar exige `health_diary` em vigor; apagar não. */
export const mealOpDataSchema = z.object({
  eatenAt: instant,
  kind: mealKindSchema,
  description: z.string().min(1).max(500),
  kcal: kcal.nullable(),
  proteinG: grams.nullable(),
  carbsG: grams.nullable(),
  fatG: grams.nullable(),
  photoId: z.uuid().nullable(),
}).strict();

export class MealsAthleteParamDto extends createZodDto(athleteRefParamSchema) {}
export class MealIdParamDto extends createZodDto(mealIdParamSchema) {}
export class ListMealsQueryDto extends createZodDto(listMealsQuerySchema) {}
export class MealSummaryQueryDto extends createZodDto(mealSummaryQuerySchema) {}
export class RequestMealAnalysisBodyDto extends createZodDto(requestMealAnalysisBodySchema) {}
export class ConfirmMealAnalysisDto extends createZodDto(confirmMealAnalysisRequestSchema) {}
