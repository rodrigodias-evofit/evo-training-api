import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';

// Rotas 74 a 80 (HIST-ET-021). Os códigos de formato são os do motor do método (FORMAT_CODES, L-36).
export const wodFormatSchema = z.enum(['amrap', 'emom', 'for_time', 'ladder_21_15_9', 'chipper', 'n_rounds', 'death_by', 'intervals', 'tabata', 'engine']);
export const wodStateSchema = z.enum(['draft', 'published', 'archived']);
export const wodModalitySchema = z.enum(['solo', 'pair', 'trio']);
const pairSplitSchema = z.enum(['alternate', 'free']);
const param = z.number().int().min(1).max(999).nullable(); // a faixa de cada formato é regra do servidor (FORMAT, 422)

const formatParamsInput = z.object({ minutes: param, rounds: param, step: param, everyMin: param, times: param });
export const movementInputSchema = z.object({
  exerciseId: z.uuid(),
  reps: z.number().int().min(1).max(999).nullable(),
  durationSec: z.number().int().min(1).max(7200).nullable(),
  distanceM: z.number().int().min(1).max(100000).nullable(),
  calories: z.number().int().min(1).max(999).nullable(),
  rxText: z.string().max(60).nullable(),
  scaledExerciseId: z.uuid().nullable(),
  scaledText: z.string().max(60).nullable(),
}).refine((m) => m.reps !== null || m.durationSec !== null || m.distanceM !== null || m.calories !== null, { message: 'movimento sem medida' });
export const blockInputSchema = z.object({
  title: z.string().max(60).nullable(),
  description: z.string().max(200).nullable(),
  movements: z.array(movementInputSchema).min(1).max(12),
});
// Rotas 75 e 77: a estrutura inteira. Dupla exige pairSplit; os demais o deixam nulo (regra FORMAT, 422).
export const wodRequestSchema = z.object({
  title: z.string().min(1).max(80),
  format: wodFormatSchema,
  formatParams: formatParamsInput,
  timeCapSec: z.number().int().min(60).max(7200).nullable(),
  modality: wodModalitySchema,
  pairSplit: pairSplitSchema.nullable(),
  cohortId: z.uuid().nullable(), // nulo = equipe inteira
  notes: z.string().max(300).nullable(),
  blocks: z.array(blockInputSchema).min(1).max(5),
});
// Rota 78: cohortId ausente mantém a turma; nulo passa para a equipe inteira
export const publishWodRequestSchema = z.object({ cohortId: z.uuid().nullable().optional() });

const outParams = z.object({
  minutes: z.number().int().nullable(), rounds: z.number().int().nullable(), step: z.number().int().nullable(),
  everyMin: z.number().int().nullable(), times: z.number().int().nullable(),
});
const movementOutput = z.object({
  id: z.uuid(),
  position: z.number().int(),
  exerciseId: z.uuid(),
  exerciseName: z.string(),
  videoQuery: z.string(),
  reps: z.number().int().nullable(),
  durationSec: z.number().int().nullable(),
  distanceM: z.number().int().nullable(),
  calories: z.number().int().nullable(),
  rxText: z.string().nullable(),
  scaledExerciseId: z.uuid().nullable(),
  scaledExerciseName: z.string().nullable(),
  scaledText: z.string().nullable(),
});
export const wodSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  format: wodFormatSchema,
  formatParams: outParams,
  timeCapSec: z.number().int().nullable(),
  modality: wodModalitySchema,
  pairSplit: pairSplitSchema.nullable(),
  state: wodStateSchema,
  cohortId: z.uuid().nullable(),
  cohortName: z.string().nullable(),
  notes: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  authorId: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  footerSplit: z.string().nullable(),
  blocks: z.array(z.object({
    id: z.uuid(),
    position: z.number().int(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    movements: z.array(movementOutput),
  })),
});
export const wodListItemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  format: wodFormatSchema,
  modality: wodModalitySchema,
  state: wodStateSchema,
  cohortId: z.uuid().nullable(),
  cohortName: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export const wodsPageSchema = z.object({ items: z.array(wodListItemSchema), nextCursor: z.string().nullable() });
export const conversionSuggestionSchema = z.object({
  blockPosition: z.number().int(),
  movementPosition: z.number().int(),
  exerciseId: z.uuid(),
  missingEquipment: z.string(),
  athletesMissing: z.number().int(), // quantos alunos da turma não têm o equipamento; nunca o nome deles
  conversion: z.string().nullable(),
});
export const wodDetailSchema = z.object({ wod: wodSchema, conversions: z.array(conversionSuggestionSchema) });
export const wodBoardSchema = z.object({
  wodId: z.uuid(),
  groups: z.array(z.object({
    scale: z.enum(['rx', 'scaled']),
    resultKind: z.enum(['time', 'rounds_reps', 'load']),
    entries: z.array(z.object({
      position: z.number().int().min(1),
      athleteId: z.uuid().nullable(),
      athleteName: z.string().nullable(),
      isMe: z.boolean(),
      timeMs: z.number().int().nullable(),
      rounds: z.number().int().nullable(),
      extraReps: z.number().int().nullable(),
      loadKg: z.number().nullable(),
      performedAt: z.iso.datetime(),
    })),
  })),
});

// Rota 74: GET /v1/wods
export const wodsQuerySchema = z.object({ state: wodStateSchema.optional(), cursor: cursorSchema.optional(), limit: pageLimitSchema });
// Rotas 76 a 80: id do WOD
export const wodIdParamSchema = z.object({ wodId: z.uuid() });

export class WodsQueryDto extends createZodDto(wodsQuerySchema) {}
export class WodIdParamDto extends createZodDto(wodIdParamSchema) {}
export class WodRequestDto extends createZodDto(wodRequestSchema) {}
export class PublishWodDto extends createZodDto(publishWodRequestSchema) {}
