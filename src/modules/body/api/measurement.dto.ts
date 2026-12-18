import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';

// Rota 92 (HIST-ET-025) e a entidade `measurement` da sincronização (rota 64). Medida corporal é dado de saúde (L-3).
// Marca: 92 @HealthRoute('health', 'health_diary'). O próprio aluno lê com `health_diary` em vigor; o treinador vinculado, com `health` e
// `health_diary` em vigor (texto vigente, L-41). Formato errado responde 400 e regra quebrada (from depois de to) responde 422 (L-89).
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; measurement.contract.spec.ts confere que os dois dizem o mesmo.

const dateSchema = z.iso.date();
/** Faixas aceitas. O banco repete as mesmas por CHECK (segunda barreira). */
export const MEASUREMENT_LIMITS = { weightKg: { min: 20, max: 400 }, circumferenceCm: { min: 10, max: 300 } } as const;
const weightKg = z.number().min(MEASUREMENT_LIMITS.weightKg.min).max(MEASUREMENT_LIMITS.weightKg.max);
const circumference = z.number().min(MEASUREMENT_LIMITS.circumferenceCm.min).max(MEASUREMENT_LIMITS.circumferenceCm.max);
/** As medidas da tela, na ordem da tela. */
export const MEASUREMENT_METRICS = ['weightKg', 'waistCm', 'hipCm', 'chestCm', 'armCm', 'thighCm'] as const;

// ---- Parâmetros ----
export const measurementsAthleteParamSchema = z.object({ athleteId: z.string().min(1).max(64) }); // uuid ou "me" (só o aluno); outro texto vira 404
/** Rota 92. `from` e `to` filtram `measuredOn`, inclusive. */
export const listMeasurementsQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});

// ---- Entidade `measurement` da sincronização (o `data` da operação; a história a chama de MeasurementData) ----
/**
 * As circunferências são obrigatórias no corpo, com `null` quando não foram medidas. Campo a mais (como `athleteId`): VALIDATION.
 * Data inexistente, anterior a 2000-01-01 ou depois de amanhã (UTC) também é VALIDATION; essa conferência é do tratador (etapa 2).
 */
export const measurementOpDataSchema = z
  .object({
    measuredOn: dateSchema,
    weightKg,
    waistCm: circumference.nullable(),
    hipCm: circumference.nullable(),
    chestCm: circumference.nullable(),
    armCm: circumference.nullable(),
    thighCm: circumference.nullable(),
  })
  .strict();

// ---- Resposta da rota 92 ----
export const measurementSchema = z.object({
  id: z.uuid(),
  measuredOn: dateSchema,
  weightKg,
  waistCm: circumference.nullable(),
  hipCm: circumference.nullable(),
  chestCm: circumference.nullable(),
  armCm: circumference.nullable(),
  thighCm: circumference.nullable(),
  rev: z.number().int().min(1),
  createdAt: z.iso.datetime(),
});
export const measurementsPageSchema = z.object({ items: z.array(measurementSchema), nextCursor: z.string().nullable() });

export type MeasurementData = z.infer<typeof measurementOpDataSchema>;
export type MeasurementDto = z.infer<typeof measurementSchema>;

export class MeasurementsAthleteParamDto extends createZodDto(measurementsAthleteParamSchema) {}
export class ListMeasurementsQueryDto extends createZodDto(listMeasurementsQuerySchema) {}
