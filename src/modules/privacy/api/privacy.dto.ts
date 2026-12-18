import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';
import { CONSENT_KINDS } from '../../access/index.js';

// Rotas 8 e 97 a 103 (HIST-ET-027): direitos do titular. Todas levam @NoHealth(): o aluno só atua sobre os próprios dados, por actor.userId.
// Formato errado responde 400; senha vazia ou errada responde 422 PASSWORD_INVALID (L-24, L-89).
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; privacy.contract.spec.ts confere que os dois dizem o mesmo.

const instant = z.iso.datetime();
const password = z.string().max(128);

/** Estados de `export_requests` (migração da HIST-ET-027). */
export const EXPORT_STATUSES = ['queued', 'running', 'ready', 'failed', 'expired', 'deleted'] as const;
/** Ações `access.*` de AUDIT_ACTIONS que o histórico de acesso mostra (o contrato confere contra a lista fechada da auditoria). */
export const ACCESS_HISTORY_ACTIONS = ['access.health_read', 'access.photo_view'] as const;
export const ACCESS_SCOPES = ['health', 'photo', 'album', 'other'] as const;
/** Validade do link de download (rota 99) e da exportação pronta. */
export const EXPORT_LIMITS = { linkTtlSec: 300, readyHours: 48, perDay: 3, listSize: 10 } as const;

// ---- Rota 8: PATCH /v1/me ----
/** Só os campos enviados mudam. Sem name, email nem birthDate: 400. E-mail e data de nascimento exigem currentPassword (422 sem ela). */
export const updateMeRequestSchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    email: z.email().max(254).optional(),
    birthDate: z.iso.date().optional(),
    currentPassword: password.optional(),
  })
  .strict()
  .refine((b) => b.name !== undefined || b.email !== undefined || b.birthDate !== undefined, { message: 'nenhum campo para mudar' });

// ---- Rotas 97 a 101 ----
export const exportIdParamSchema = z.object({ exportId: z.uuid() });
/** Rota 97: sem corpo, ou corpo vazio (`{}`). Campo a mais: 400. */
export const requestExportBodySchema = z.preprocess((v) => v ?? {}, z.object({}).strict());
export const requestExportResponseSchema = z.object({ exportId: z.uuid() });
export const exportSchema = z.object({
  id: z.uuid(),
  status: z.enum(EXPORT_STATUSES),
  createdAt: instant,
  expiresAt: instant.nullable(),
  bytes: z.number().int().min(0).nullable(),
  failureCode: z.string().max(40).nullable(),
});
export const exportsResponseSchema = z.object({ items: z.array(exportSchema).max(EXPORT_LIMITS.listSize) });
/** Rotas 99 e 101: a senha atual, conferida de novo (L-46). Vazia ou errada: 422 PASSWORD_INVALID. */
export const passwordRequestSchema = z.object({ password }).strict();
/** `url` é o caminho relativo da rota 100, já assinado: `/v1/me/exports/<id>/download?exp=<exp>&u=<tenantId>.<userId>&sig=<sig>`. */
export const exportLinkResponseSchema = z.object({
  url: z.string().regex(/^\/v1\/me\/exports\/[0-9a-f-]{36}\/download\?exp=[0-9]{1,12}&u=[0-9a-f-]{36}\.[0-9a-f-]{36}&sig=[0-9a-f]{64}$/),
  expiresAt: instant,
});
/**
 * Rota 100: a consulta do link assinado. Só documenta o formato válido: a guarda do link lê a consulta crua,
 * e qualquer valor ausente, alterado ou fora do formato responde 404 (nunca 400).
 */
export const exportDownloadQuerySchema = z.object({
  exp: z.string().regex(/^[0-9]{1,12}$/),
  u: z.string().regex(/^[0-9a-f-]{36}\.[0-9a-f-]{36}$/),
  sig: z.string().regex(/^[0-9a-f]{64}$/),
});
/** Cabeçalhos do arquivo (rota 100). */
export const EXPORT_FILE_HEADERS = { contentType: 'application/zip', disposition: 'attachment; filename="meus-dados.zip"', cacheControl: 'private, no-store' } as const;
export const requestDeletionResponseSchema = z.object({ deletionId: z.uuid() });

// ---- Rota 102 ----
export const accessHistoryQuerySchema = z.object({ cursor: cursorSchema.optional(), limit: pageLimitSchema });
export const accessEventSchema = z.object({
  id: z.uuid(),
  at: instant,
  actorName: z.string(),
  actorRole: z.enum(['coach', 'admin']),
  action: z.enum(ACCESS_HISTORY_ACTIONS),
  scope: z.enum(ACCESS_SCOPES),
});
export const accessHistoryPageSchema = z.object({ items: z.array(accessEventSchema), nextCursor: z.string().nullable() });

// ---- Rota 103 (pública) ----
export const noticeSchema = z.object({
  version: z.string().min(1).max(40),
  updatedAt: z.iso.date(),
  contact: z.object({ name: z.string(), email: z.string() }),
  sections: z.array(z.object({ title: z.string(), body: z.string() })),
  consents: z.array(z.object({ kind: z.enum(CONSENT_KINDS), label: z.string(), description: z.string() })),
});
/** Cabeçalho da rota 103. */
export const NOTICE_CACHE_CONTROL = 'public, max-age=300';

export class UpdateMeDto extends createZodDto(updateMeRequestSchema) {}
export class ExportIdParamDto extends createZodDto(exportIdParamSchema) {}
export class RequestExportBodyDto extends createZodDto(requestExportBodySchema) {}
export class PasswordRequestDto extends createZodDto(passwordRequestSchema) {}
export class AccessHistoryQueryDto extends createZodDto(accessHistoryQuerySchema) {}
