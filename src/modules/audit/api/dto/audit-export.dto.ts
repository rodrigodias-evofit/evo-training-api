import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { auditActionSchema } from './audit.dto.js';

// Rota 26 (HIST-ET-028): GET /v1/audit/export.csv, só administrador. Filtros com os mesmos nomes da rota 25.
// from e to são dias no fuso da equipe, os dois inclusive. Ausentes ou mal escritos: 400. to antes de from ou mais de 366 dias: 422 (L-89).
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; audit-export.contract.spec.ts confere que os dois dizem o mesmo.

export const AUDIT_EXPORT_MAX_DAYS = 366;
export const CSV_COLUMNS = ['data_hora', 'ator_id', 'ator_papel', 'acao', 'aluno_id', 'tipo_objeto', 'objeto_id', 'requisicao'] as const;
export const AUDIT_CSV_HEADERS = { contentType: 'text/csv; charset=utf-8', cacheControl: 'private, no-store' } as const;

export const auditExportQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  actorId: z.uuid().optional(),
  subjectId: z.uuid().optional(),
  action: auditActionSchema.optional(),
});

export class AuditExportQueryDto extends createZodDto(auditExportQuerySchema) {}
