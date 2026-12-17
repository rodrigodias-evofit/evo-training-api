import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** Papéis do usuário, como a API os devolve. */
export const rolesSchema = z.object({ admin: z.boolean(), coach: z.boolean(), athlete: z.boolean() });

export const teamBrandSchema = z.object({ name: z.string(), accentHex: z.string().nullable() });

export const userSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  roles: rolesSchema,
});

// Rota 1: POST /v1/auth/login
export const loginRequestSchema = z.object({
  email: z.string().min(1).max(254),
  password: z.string().min(1).max(128),
  client: z.enum(['web', 'mobile']),
  deviceLabel: z.string().max(80).optional(),
  deviceId: z.uuid().optional(),
});
export const loginResponseSchema = z.object({
  token: z.string(),
  user: userSummarySchema,
  team: teamBrandSchema,
});

export class LoginDto extends createZodDto(loginRequestSchema) {}
