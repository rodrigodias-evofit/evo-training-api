import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// Rota 23: PUT /v1/team/athletes/:athleteId/coach
export const athleteIdParamSchema = z.object({ athleteId: z.uuid() });
export const changeCoachRequestSchema = z.object({ coachId: z.uuid() });
export const athleteLinkSchema = z.object({
  id: z.uuid(),
  athleteId: z.uuid(),
  coachId: z.uuid(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(), // sempre nulo: a resposta é o vínculo ativo
});

export class AthleteIdParamDto extends createZodDto(athleteIdParamSchema) {}
export class ChangeCoachDto extends createZodDto(changeCoachRequestSchema) {}
