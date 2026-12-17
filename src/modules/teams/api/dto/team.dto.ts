import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// Rotas 15 e 16: GET e PATCH /v1/team
export const teamResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  accentHex: z.string().nullable(), // #RRGGBB em maiúsculas; nulo = tema neutro
  timezone: z.string(),
});
export const updateTeamRequestSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  accentHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(), // nulo volta ao tema neutro
});

export class UpdateTeamDto extends createZodDto(updateTeamRequestSchema) {}
