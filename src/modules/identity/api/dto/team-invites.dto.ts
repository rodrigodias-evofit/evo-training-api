import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { rolesSchema } from './auth.dto.js';
import { cursorSchema, pageLimitSchema } from './team-users.dto.js';

// Nenhuma resposta traz o token do convite: ele só vai por e-mail (auditoria B4).
export const inviteStateSchema = z.enum(['open', 'used', 'revoked', 'expired']);

// Rota 19: POST /v1/team/invites (idempotente)
export const createInviteRequestSchema = z.object({
  email: z.string().min(1).max(254),
  roles: rolesSchema,
  coachId: z.uuid().optional(), // só para aluno: ROLE_INVALID se não for treinador ativo da equipe
  adultConfirmed: z.boolean().optional(), // aluno: obrigatório e true (quem convida confirma 18 anos ou mais); sem ele, 422
});
export const inviteItemSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  roles: rolesSchema,
  coachId: z.uuid().nullable(),
  state: inviteStateSchema,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  usedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
});

// Rota 20: GET /v1/team/invites
export const teamInvitesQuerySchema = z.object({
  state: inviteStateSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});
export const teamInvitesPageSchema = z.object({
  items: z.array(inviteItemSchema),
  nextCursor: z.string().nullable(),
});

// Rotas 21 e 22: POST /v1/team/invites/:inviteId/resend (idempotente) e DELETE /v1/team/invites/:inviteId
export const inviteIdParamSchema = z.object({ inviteId: z.uuid() });

export class CreateInviteDto extends createZodDto(createInviteRequestSchema) {}
export class TeamInvitesQueryDto extends createZodDto(teamInvitesQuerySchema) {}
export class InviteIdParamDto extends createZodDto(inviteIdParamSchema) {}
