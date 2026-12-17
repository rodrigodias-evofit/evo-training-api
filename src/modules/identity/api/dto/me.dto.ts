import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { rolesSchema, teamBrandSchema, userSummarySchema } from './auth.dto.js';

export const termsDocKindSchema = z.enum(['terms', 'privacy']);

// Rota 7: GET /v1/me
export const meResponseSchema = z.object({
  user: userSummarySchema,
  roles: rolesSchema,
  team: teamBrandSchema,
  termsPending: z.array(z.object({ docKind: termsDocKindSchema, version: z.number().int() })),
});

// Rota 9: POST /v1/me/password
export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().max(128), // o tamanho mínimo é regra de negócio (PASSWORD_WEAK, 422)
});

// Rota 10: GET /v1/me/sessions
export const sessionItemSchema = z.object({
  id: z.uuid(),
  client: z.enum(['web', 'mobile']),
  deviceLabel: z.string().nullable(),
  lastUsedAt: z.iso.datetime(),
  current: z.boolean(),
});
export const sessionListResponseSchema = z.array(sessionItemSchema);

// Rota 11: DELETE /v1/me/sessions/:sessionId
export const sessionIdParamSchema = z.object({ sessionId: z.uuid() });

// Rota 13: GET /v1/me/terms
export const termsDocumentSchema = z.object({
  docKind: termsDocKindSchema,
  version: z.number().int(),
  bodyPt: z.string(),
  publishedAt: z.iso.datetime(),
  accepted: z.boolean(),
  acceptedAt: z.iso.datetime().nullable(),
});
export const termsResponseSchema = z.object({ documents: z.array(termsDocumentSchema) });

// Rota 14: POST /v1/me/terms-acceptances
export const termsAcceptanceRequestSchema = z.object({
  docKind: termsDocKindSchema,
  version: z.number().int().min(1),
});

export class ChangePasswordDto extends createZodDto(changePasswordRequestSchema) {}
export class SessionIdParamDto extends createZodDto(sessionIdParamSchema) {}
export class TermsAcceptanceDto extends createZodDto(termsAcceptanceRequestSchema) {}
