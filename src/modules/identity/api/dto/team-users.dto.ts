import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { rolesSchema } from './auth.dto.js';

export const pageLimitSchema = z.coerce.number().int().min(1).max(100).default(50);
export const cursorSchema = z.string().min(1).max(200); // base64url opaco

// Rota 17: GET /v1/team/users
export const teamUsersQuerySchema = z.object({
  role: z.enum(['admin', 'coach', 'athlete']).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});
export const teamUserItemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  roles: rolesSchema,
  status: z.enum(['active', 'disabled']), // usuário apagado (LGPD) não aparece na lista
  lastLoginAt: z.iso.datetime().nullable(),
});
export const teamUsersPageSchema = z.object({
  items: z.array(teamUserItemSchema),
  nextCursor: z.string().nullable(),
});

// Rota 18: PATCH /v1/team/users/:userId
export const userIdParamSchema = z.object({ userId: z.uuid() });
export const updateUserRequestSchema = z.object({
  roles: z.object({ admin: z.boolean().optional(), coach: z.boolean().optional() }).optional(), // aluno não muda de papel
  status: z.enum(['active', 'disabled']).optional(),
});

export class TeamUsersQueryDto extends createZodDto(teamUsersQuerySchema) {}
export class UserIdParamDto extends createZodDto(userIdParamSchema) {}
export class UpdateUserDto extends createZodDto(updateUserRequestSchema) {}
