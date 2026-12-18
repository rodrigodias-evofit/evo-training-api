import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { attachmentDisposition } from '../../../platform/http/index.js';

// Rotas 59 e 60 (HIST-ET-017): pedir e baixar o PDF da semana publicada.
// O PDF não carrega saúde (lesão, medida, refeição, foto, autorização): as duas rotas levam @NoHealth().
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; pdf.contract.spec.ts confere que os dois dizem o mesmo.

/** Os cinco estados de pdf_artifacts mais `none` (a versão ainda não tem artefato). */
export const PDF_STATUSES = ['none', 'pending', 'rendering', 'ready', 'qa_failed', 'failed'] as const;
export const pdfStatusSchema = z.enum(PDF_STATUSES);
/** Estados que a rota 59 pode devolver: o artefato acabou de nascer ou já estava na fila. */
export const requestedPdfStatusSchema = z.enum(['pending', 'rendering']);
/** Motivo gravado no artefato. Só o treinador o vê. */
export const PDF_FAILURE_CODES = ['PDF_QA_FAILED', 'PDF_RENDER_FAILED'] as const;
export const pdfFailureCodeSchema = z.enum(PDF_FAILURE_CODES);

// ---- Parâmetros ----
export const pdfVersionParamSchema = z.object({ versionId: z.uuid() });
/** Rota 60. `meta=1` pede o estado em JSON; sem ele a rota devolve o arquivo. Outro valor: 400. */
export const pdfMetaQuerySchema = z.object({ meta: z.literal('1').optional() });
/** Rota 59: corpo vazio. */
export const pdfRequestBodySchema = z.object({}).strict();

// ---- Rota 59 ----
export const requestPdfResponseSchema = z.object({
  artifactId: z.uuid(),
  status: requestedPdfStatusSchema,
});

// ---- Rota 60 ----
/** Um problema que a checagem de qualidade achou. `suggestion` vem de QA_SUGGESTIONS(kind)[code] e é sempre um texto. */
export const pdfProblemSchema = z.object({
  code: z.string().min(1).max(40),
  page: z.number().int().min(1).max(20).nullable(),
  detail: z.string().max(300),
  suggestion: z.string().min(1).max(300),
});
export const pdfMetaSchema = z.object({
  artifactId: z.uuid().nullable(),
  status: pdfStatusSchema,
  fileName: z.string().regex(/^[A-Za-z0-9_]{1,80}\.pdf$/).nullable(),
  pages: z.number().int().min(1).max(20).nullable(),
  bytes: z.number().int().min(1).nullable(),
  generatedAt: z.iso.datetime().nullable(),
  failureCode: pdfFailureCodeSchema.nullable(),
  problems: z.array(pdfProblemSchema).max(50),
  deliveredAt: z.iso.datetime().nullable(),
});
/** `details[0]` do erro PDF_QA_FAILED (409, só para o treinador). */
export const pdfQaFailedDetailsSchema = z.object({ problems: z.array(pdfProblemSchema).max(50) });
/** `details[0]` do erro WEEK_NOT_PUBLISHED na rota 59. */
export const pdfNotPublishedDetailsSchema = z.object({ state: z.enum(['draft', 'in_review', 'archived']) });

/** Cabeçalhos do arquivo (rota 60 sem `meta`). */
export const PDF_FILE_HEADERS = {
  contentType: 'application/pdf',
  cacheControl: 'private, no-store',
  /** `attachment; filename="<file_name>"`, só depois de conferir o nome com a regra fixa de anexo (platform/http/attachment.ts). */
  disposition: (fileName: string): string => attachmentDisposition(fileName),
  /** ETag forte: o SHA-256 dos bytes em hexadecimal, entre aspas. */
  etag: (sha256Hex: string): string => `"${sha256Hex}"`,
} as const;

export class PdfRequestBodyDto extends createZodDto(pdfRequestBodySchema) {}
export class PdfMetaQueryDto extends createZodDto(pdfMetaQuerySchema) {}
export class PdfVersionParamDto extends createZodDto(pdfVersionParamSchema) {}
