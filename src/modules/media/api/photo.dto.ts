import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// Rotas 88 a 91 (HIST-ET-023): enviar foto, link assinado de 300 s, conteúdo pelo link e apagar.
// Marcas (L-25 e L-47): 88, 89 e 90 health_diary e album (a política da finalidade decide qual vale; 88 com album desde o contrato do sprint 6); 91 @NoHealth().
// O módulo `media` não importa `access`: as marcas usam `HealthRouteMark` de platform/http.
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; photo.contract.spec.ts confere que os dois dizem o mesmo.

export const PHOTO_PURPOSES = ['meal', 'album'] as const;
export const photoPurposeSchema = z.enum(PHOTO_PURPOSES);
/** Ângulo da foto de álbum (HIST-ET-026). Foto de refeição não tem ângulo. */
export const photoAngleSchema = z.enum(['front', 'side', 'back']);
/** Limites do envio (rota 88). Acima deles: 413 FILE_TOO_LARGE. */
export const PHOTO_LIMITS = { maxBytes: 10 * 1024 * 1024, maxPixels: 50_000_000, maxSide: 1600, linkTtlSec: 300, uploadsPerMinute: 10 } as const;

// ---- Parâmetros ----
export const photoIdParamSchema = z.object({ photoId: z.uuid() });
/** Rota 88: os campos de texto do corpo multipart. O arquivo (`file`) chega à parte, pelo leitor de multipart. */
export const uploadPhotoFieldsSchema = z.object({
  purpose: photoPurposeSchema,
  angle: photoAngleSchema.optional(),
  takenOn: z.iso.date().optional(),
});
/**
 * Rota 90: a consulta do link assinado. Só documenta o formato válido: a guarda do link lê a consulta crua,
 * e qualquer valor ausente, alterado ou fora do formato responde 404 (nunca 400).
 */
export const photoContentQuerySchema = z.object({
  exp: z.string().regex(/^[0-9]{1,12}$/),
  u: z.string().regex(/^[0-9a-f-]{36}\.[0-9a-f-]{36}$/),
  sig: z.string().regex(/^[0-9a-f]{64}$/),
});

// ---- Respostas ----
export const photoSchema = z.object({
  id: z.uuid(),
  purpose: photoPurposeSchema,
  angle: photoAngleSchema.nullable(),
  takenOn: z.iso.date().nullable(),
  width: z.number().int().min(1).max(1600),
  height: z.number().int().min(1).max(1600),
  bytes: z.number().int().min(1),
  createdAt: z.iso.datetime(),
});
/** `url` é o caminho relativo da rota 90, já assinado: `/v1/photos/<id>/content?exp=<exp>&u=<tenantId>.<userId>&sig=<sig>`. */
export const photoLinkResponseSchema = z.object({
  url: z.string().regex(/^\/v1\/photos\/[0-9a-f-]{36}\/content\?exp=[0-9]{1,12}&u=[0-9a-f-]{36}\.[0-9a-f-]{36}&sig=[0-9a-f]{64}$/),
  expiresAt: z.iso.datetime(),
});

/** Cabeçalhos da imagem (rota 90). */
export const PHOTO_CONTENT_HEADERS = { contentType: 'image/jpeg', cacheControl: 'private, no-store', noSniff: 'nosniff' } as const;

export class PhotoIdParamDto extends createZodDto(photoIdParamSchema) {}
