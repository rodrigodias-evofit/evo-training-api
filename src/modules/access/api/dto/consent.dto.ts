import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// Rotas 37, 38 e 39 (HIST-ET-010). As seis autorizações, sempre nesta ordem.
export const CONSENT_KINDS = ['health', 'health_diary', 'meal_ai', 'album', 'album_coach', 'bodyfat'] as const;
export const consentKindSchema = z.enum(CONSENT_KINDS);
// Lista fechada (L-92): never = sem decisão; granted, declined e revoked = última decisão gravada.
export const consentStateNameSchema = z.enum(['never', 'granted', 'declined', 'revoked']);

// Rota 37: GET /v1/consents/texts (só a versão vigente de cada tipo)
export const consentTextsResponseSchema = z.object({
  texts: z.array(z.object({ kind: consentKindSchema, version: z.number().int(), bodyPt: z.string(), publishedAt: z.iso.datetime() })),
});

// Rotas 38 e 39: estado completo de um tipo. `stale` = concedida em texto que já foi substituído; vale como não concedida.
export const consentStatusSchema = z.object({
  kind: consentKindSchema,
  state: consentStateNameSchema,
  decidedAt: z.iso.datetime().nullable(),
  textVersion: z.number().int().nullable(),
  currentTextVersion: z.number().int(),
  stale: z.boolean(),
});
export const consentsResponseSchema = z.object({ consents: z.array(consentStatusSchema) });

// Rota 39: POST /v1/athletes/me/consents
export const decideConsentRequestSchema = z.object({
  kind: consentKindSchema,
  textVersion: z.number().int().min(1),
  decision: z.enum(['granted', 'declined', 'revoked']),
  eraseData: z.boolean().optional(), // só com revoked de album, health_diary ou health; outro uso responde 422
});

export class DecideConsentDto extends createZodDto(decideConsentRequestSchema) {}
