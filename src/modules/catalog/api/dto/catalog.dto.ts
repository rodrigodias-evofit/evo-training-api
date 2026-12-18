import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../../platform/http/index.js';
import { EXERCISE_NAME_RE } from '../../../../platform/text/index.js';

// Rotas 40 a 46 (HIST-ET-009).
// Regiões que um exercício carrega (L-30). `other` só existe em lesão, nunca em exercício.
export const exerciseRegionSchema = z.enum(['neck', 'shoulder', 'elbow_wrist', 'upper_back', 'lower_back', 'hip', 'knee', 'ankle_foot']);
export const exerciseKindSchema = z.enum(['strength', 'gymnastics', 'cardio', 'accessory']);
export const lookupCodeSchema = z.string().regex(/^[a-z_]{2,30}$/); // formato do código; se existe é regra de negócio (422)
const uniqueList = <T extends z.ZodType>(item: T, max: number, min = 0) =>
  z.array(item).min(min).max(max).refine((a) => new Set(a).size === a.length, 'sem repetição');

// Rota 40: GET /v1/catalog/meta (igual para todos os papéis)
const codeName = z.object({ code: z.string(), namePt: z.string() });
export const catalogMetaSchema = z.object({
  methodVersion: z.string(),
  equipment: z.array(codeName), // ordem de exibição
  patterns: z.array(codeName),
  formats: z.array(z.object({ code: z.string(), labelPt: z.string(), params: z.array(z.object({ name: z.string(), min: z.number().int(), max: z.number().int() })) })),
  conversions: z.object({
    lbToKg: z.array(z.object({ lb: z.number(), kg: z.number() })),
    runEquivalents: z.array(z.object({ runM: z.number(), bikeCal: z.tuple([z.number(), z.number()]), rowM: z.number().nullable(), doubleUnders: z.number().nullable() })),
    rpePct: z.array(z.object({ pct: z.number(), rpe: z.tuple([z.number(), z.number()]) })),
    duToSu: z.literal(2),
  }),
  intents: z.array(z.object({ code: z.string(), labelPt: z.string() })),
});

// Exercício. Base = da plataforma (somente leitura); team = da equipe.
const exerciseShape = {
  id: z.uuid(),
  slug: z.string(),
  namePt: z.string(),
  patternCode: z.string(),
  kind: exerciseKindSchema,
  isTechnique: z.boolean(),
  highImpact: z.boolean(),
  stressRegions: z.array(exerciseRegionSchema),
  videoQuery: z.string(),
  equipment: z.array(z.string()),
  scope: z.enum(['base', 'team']),
  archived: z.boolean(),
};
export const exerciseSchema = z.object(exerciseShape);
const substituteRefSchema = z.object({ id: z.uuid(), slug: z.string(), namePt: z.string() });
export const exerciseSubstituteSchema = z.object({ missingEquipmentCode: z.string(), substitute: substituteRefSchema });
export const exerciseDetailSchema = z.object({ ...exerciseShape, substitutes: z.array(exerciseSubstituteSchema) });
export const exercisesPageSchema = z.object({ items: z.array(exerciseSchema), nextCursor: z.string().nullable() });

// Rota 41: GET /v1/catalog/exercises
export const exercisesQuerySchema = z.object({
  q: z.string().min(1).max(80).optional(),
  pattern: lookupCodeSchema.optional(),
  kind: exerciseKindSchema.optional(),
  equipment: z.string().min(1).max(600).optional(), // códigos separados por vírgula; basta o exercício exigir um deles
  includeArchived: z.enum(['true', 'false']).optional(), // padrão false; o aluno é ignorado
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});

// Rota 42, 44, 45 e 46: id do exercício
export const exerciseIdParamSchema = z.object({ id: z.uuid() });

// Rota 43: POST /v1/catalog/exercises. Os padrões (false) vêm só aqui: o PATCH não pode reaplicá-los.
const writableShape = {
  namePt: z.string().min(1).max(80).regex(EXERCISE_NAME_RE), // o nome vai à IA: letras, números, espaço e . , ; : ! ? ( ) ' / -
  patternCode: lookupCodeSchema,
  kind: exerciseKindSchema,
  stressRegions: uniqueList(exerciseRegionSchema, 8, 1),
  videoQuery: z.string().min(1).max(100),
  equipment: uniqueList(lookupCodeSchema, 6),
};
export const createExerciseRequestSchema = z.object({
  ...writableShape,
  videoQuery: writableShape.videoQuery.optional(), // sem ela, a API gera a partir do nome
  highImpact: z.boolean().default(false),
  isTechnique: z.boolean().default(false),
});
// Rota 44: PATCH /v1/catalog/exercises/:id (qualquer subconjunto)
export const updateExerciseRequestSchema = z.object({
  namePt: writableShape.namePt.optional(),
  patternCode: writableShape.patternCode.optional(),
  kind: writableShape.kind.optional(),
  stressRegions: writableShape.stressRegions.optional(), // se vier, não pode ser vazia
  videoQuery: writableShape.videoQuery.optional(),
  equipment: writableShape.equipment.optional(), // troca a lista; substituto de equipamento que saiu é apagado
  highImpact: z.boolean().optional(),
  isTechnique: z.boolean().optional(),
});

// Rota 46: PUT /v1/catalog/exercises/:id/substitutes (troca a lista inteira; lista vazia apaga todos)
export const setSubstitutesRequestSchema = z.object({
  substitutes: z.array(z.object({ missingEquipmentCode: lookupCodeSchema, substituteId: z.uuid() })).max(6),
});
export const substitutesResponseSchema = z.object({ substitutes: z.array(exerciseSubstituteSchema) });

export class ExercisesQueryDto extends createZodDto(exercisesQuerySchema) {}
export class ExerciseIdParamDto extends createZodDto(exerciseIdParamSchema) {}
export class CreateExerciseDto extends createZodDto(createExerciseRequestSchema) {}
export class UpdateExerciseDto extends createZodDto(updateExerciseRequestSchema) {}
export class SetSubstitutesDto extends createZodDto(setSubstitutesRequestSchema) {}
