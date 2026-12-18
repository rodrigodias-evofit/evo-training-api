import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';

// Rotas 69 a 73 (HIST-ET-021).
const nameSchema = z.string().min(1).max(80);
const athleteIdsSchema = z
  .array(z.uuid())
  .max(200)
  .refine((a) => new Set(a).size === a.length, 'sem repetição');

export const cohortMemberSchema = z.object({ athleteId: z.uuid(), name: z.string() });
export const cohortSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  memberCount: z.number().int(), // sempre o total da turma
  members: z.array(cohortMemberSchema), // o treinador vê só os alunos vinculados a ele; o administrador vê todos
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export const cohortsPageSchema = z.object({ items: z.array(cohortSchema), nextCursor: z.string().nullable() });

// Rota 69: GET /v1/cohorts
export const cohortsQuerySchema = z.object({
  archived: z.enum(['true', 'false']).default('false'),
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});
// Rotas 71 a 73: id da turma
export const cohortIdParamSchema = z.object({ cohortId: z.uuid() });
// Rota 70: POST /v1/cohorts
export const createCohortRequestSchema = z.object({ name: nameSchema, athleteIds: athleteIdsSchema });
// Rota 71: PATCH /v1/cohorts/:cohortId (corpo vazio é 400)
export const updateCohortRequestSchema = z.object({ name: nameSchema.optional() }).refine((b) => b.name !== undefined, 'nada para alterar');
// Rota 72: PUT /v1/cohorts/:cohortId/members (lista completa)
export const setCohortMembersRequestSchema = z.object({ athleteIds: athleteIdsSchema });

export class CohortsQueryDto extends createZodDto(cohortsQuerySchema) {}
export class CohortIdParamDto extends createZodDto(cohortIdParamSchema) {}
export class CreateCohortDto extends createZodDto(createCohortRequestSchema) {}
export class UpdateCohortDto extends createZodDto(updateCohortRequestSchema) {}
export class SetCohortMembersDto extends createZodDto(setCohortMembersRequestSchema) {}
