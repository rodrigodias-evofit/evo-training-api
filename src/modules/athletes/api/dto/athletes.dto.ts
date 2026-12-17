import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../../platform/http/index.js';

const coachRefSchema = z.object({ id: z.uuid(), name: z.string() });
const athleteBase = {
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  status: z.enum(['active', 'disabled']),
  coach: coachRefSchema.nullable(), // treinador do vínculo ativo; nulo = aluno sem treinador
};

// Rota 27: GET /v1/athletes
export const athletesQuerySchema = z.object({
  q: z.string().min(1).max(100).optional(), // busca por parte do nome
  status: z.enum(['active', 'disabled']).default('active'),
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});
export const athleteListItemSchema = z.object(athleteBase);
export const athletesPageSchema = z.object({
  items: z.array(athleteListItemSchema),
  nextCursor: z.string().nullable(),
});

// Rota 28: GET /v1/athletes/:athleteId (aceita "me"; texto que não é UUID nem "me" vira 404 no gate, nunca 400)
export const athleteRefParamSchema = z.object({ athleteId: z.string().min(1).max(64) });
export const consentStateSchema = z.object({
  kind: z.enum(['health', 'health_diary', 'meal_ai', 'album', 'album_coach', 'bodyfat']),
  state: z.string(), // os valores vêm com a HIST-ET-010; até lá a lista vem vazia
});
export const athleteSummarySchema = z.object({ ...athleteBase, consents: z.array(consentStateSchema) });

export class AthletesQueryDto extends createZodDto(athletesQuerySchema) {}
export class AthleteRefParamDto extends createZodDto(athleteRefParamSchema) {}
