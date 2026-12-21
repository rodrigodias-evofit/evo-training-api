import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { rolesSchema } from './auth.dto.js';
import { termsDocKindSchema } from './me.dto.js';

const tokenSchema = z.string().min(1).max(200); // "<tenantId>.<segredo>"; o formato é conferido no caso de uso (TOKEN_INVALID)

// Rota 3: POST /v1/auth/password-reset/request (202, sem corpo, igual com e sem e-mail cadastrado)
export const passwordResetRequestSchema = z.object({ email: z.string().min(1).max(254) });

// Rota 4: POST /v1/auth/password-reset/confirm
export const passwordResetConfirmSchema = z.object({
  token: tokenSchema,
  newPassword: z.string().max(128), // o tamanho mínimo é regra de negócio (PASSWORD_WEAK, 422)
});

// Rota 5: POST /v1/auth/invites/inspect
export const inviteInspectRequestSchema = z.object({ token: tokenSchema });
export const inviteDocumentSchema = z.object({
  docKind: termsDocKindSchema,
  version: z.number().int(),
  bodyPt: z.string(),
});
export const inviteInspectResponseSchema = z.object({
  teamName: z.string(),
  roles: rolesSchema,
  emailMasked: z.string(),
  equipmentOptions: z.array(z.object({ code: z.string(), namePt: z.string() })).optional(),
  documents: z.array(inviteDocumentSchema),
});

// Rota 6: POST /v1/auth/invites/accept (201, devolve o mesmo corpo do login)
export const inviteAcceptRequestSchema = z.object({
  token: tokenSchema,
  name: z.string().min(1).max(120),
  password: z.string().max(128), // PASSWORD_WEAK, 422
  birthDate: z.iso.date().optional(), // obrigatório para aluno: AGE_UNDER_18 ou VALIDATION_FAILED
  equipment: z.array(z.string().regex(/^[a-z_]{2,30}$/)).max(17).refine((codes) => new Set(codes).size === codes.length).optional(),
  acceptedDocs: z.array(z.object({ docKind: termsDocKindSchema, version: z.number().int().min(1) })),
  client: z.enum(['web', 'mobile']),
  deviceLabel: z.string().max(80).optional(),
  deviceId: z.uuid().optional(),
});

export class PasswordResetRequestDto extends createZodDto(passwordResetRequestSchema) {}
export class PasswordResetConfirmDto extends createZodDto(passwordResetConfirmSchema) {}
export class InviteInspectDto extends createZodDto(inviteInspectRequestSchema) {}
export class InviteAcceptDto extends createZodDto(inviteAcceptRequestSchema) {}
