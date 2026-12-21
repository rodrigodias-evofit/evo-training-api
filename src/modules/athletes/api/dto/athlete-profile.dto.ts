import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { REGIONS } from '../../../../method/index.js';
import { PROFILE_FIELDS } from '../../domain/types.js';
import { athleteRefParamSchema } from './athletes.dto.js';

// Rotas 29 a 36 (HIST-ET-011). Ficha e marcas são dado comum; lesão (rotas 33 a 35) é dado de saúde e nunca aparece
// nas respostas das rotas 28, 29, 31 e 32.
const lookupCode = z.string().regex(/^[a-z_]{2,30}$/); // formato; se o código existe é regra de negócio (422)
const equipmentSchema = z.array(lookupCode).max(17).refine((a) => new Set(a).size === a.length, 'sem repetição');
export const goalSchema = z.enum(['strength', 'hypertrophy', 'conditioning', 'weight_loss', 'general']);
export const levelSchema = z.enum(['beginner', 'intermediate', 'advanced']);
export { PROFILE_FIELDS };
// Os nove valores vêm de src/method (REGIONS), os mesmos do CHECK de injuries.region. `other` só existe em lesão.
export const injuryRegionSchema = z.enum(REGIONS);

// :athleteId aceita "me" ou o UUID; texto de outro formato vira 404 no gate (mesma regra da rota 28, L-92)
export { athleteRefParamSchema };
export const athleteMarkParamSchema = z.object({ athleteId: athleteRefParamSchema.shape.athleteId, exerciseId: z.uuid() });
export const athleteInjuryParamSchema = z.object({ athleteId: athleteRefParamSchema.shape.athleteId, injuryId: z.uuid() });

// Rotas 29 e 30
export const profileSchema = z.object({
  athleteId: z.uuid(),
  goal: goalSchema.nullable(),
  level: levelSchema.nullable(),
  daysPerWeek: z.number().int().min(1).max(7).nullable(),
  minutesPerSession: z.number().int().min(20).max(180).nullable(),
  showOnBoard: z.boolean(),
  equipment: z.array(z.string()), // códigos de equipment_types (nomes na rota 40)
  complete: z.boolean(),
  missing: z.array(z.enum(PROFILE_FIELDS)), // na ordem de PROFILE_FIELDS
  bodyweightOnly: z.boolean(), // verdadeiro quando equipment é vazio
});
export const putProfileRequestSchema = z.object({
  goal: goalSchema.nullable(),
  level: levelSchema.nullable(),
  daysPerWeek: z.number().int().min(1).max(7).nullable(),
  minutesPerSession: z.number().int().min(20).max(180).nullable(),
  equipment: equipmentSchema,
});

// Rotas 31 e 32
export const markSchema = z.object({
  exerciseId: z.uuid(),
  exerciseNamePt: z.string(),
  oneRmKg: z.number(),
  measuredOn: z.iso.date(),
  source: z.enum(['tested', 'estimated']),
});
export const marksResponseSchema = z.object({ marks: z.array(markSchema) }); // a marca vigente de cada exercício, por nome do exercício
export const putMarkRequestSchema = z.object({
  oneRmKg: z.number().positive().max(999).refine((v) => Math.round(v * 100) / 100 === v, 'até 2 casas decimais'),
  measuredOn: z.iso.date(), // não pode ser depois de hoje no fuso da equipe (regra: 422)
  source: z.enum(['tested', 'estimated']),
  confirmUnusual: z.boolean().optional(), // exigido acima de 300 kg ou 30% acima da marca anterior (MARK_CONFIRM_REQUIRED)
});

// Rotas 33, 34 e 35 (dado de saúde; exigem a autorização health)
export const injurySchema = z.object({
  id: z.uuid(),
  region: injuryRegionSchema,
  patternCode: z.string().nullable(),
  note: z.string().nullable(),
  status: z.enum(['active', 'closed']),
  startedOn: z.iso.date(),
  closedOn: z.iso.date().nullable(),
  recordedBy: z.uuid(),
});
export const injuriesResponseSchema = z.object({ injuries: z.array(injurySchema), hiddenByConsent: z.boolean() });
export const createInjuryRequestSchema = z.object({
  region: injuryRegionSchema,
  patternCode: lookupCode.nullable().optional(), // só acrescenta restrição
  note: z.string().max(300).optional(),
  startedOn: z.iso.date(), // não pode ser futura no fuso da equipe (regra: 422)
});
export const updateInjuryRequestSchema = z.object({
  status: z.enum(['closed']).optional(),
  note: z.string().max(300).nullable().optional(),
  closedOn: z.iso.date().optional(), // sem ele, vale hoje no fuso da equipe
});

// Rota 36
export const preferencesRequestSchema = z.object({
  showOnBoard: z.boolean().optional(),
  equipment: equipmentSchema.optional(),
}).refine((body) => body.showOnBoard !== undefined || body.equipment !== undefined);

export class AthleteRefDto extends createZodDto(athleteRefParamSchema) {}
export class AthleteMarkParamDto extends createZodDto(athleteMarkParamSchema) {}
export class AthleteInjuryParamDto extends createZodDto(athleteInjuryParamSchema) {}
export class PutProfileDto extends createZodDto(putProfileRequestSchema) {}
export class PutMarkDto extends createZodDto(putMarkRequestSchema) {}
export class CreateInjuryDto extends createZodDto(createInjuryRequestSchema) {}
export class UpdateInjuryDto extends createZodDto(updateInjuryRequestSchema) {}
export class PreferencesDto extends createZodDto(preferencesRequestSchema) {}
