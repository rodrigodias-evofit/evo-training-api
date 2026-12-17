import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../../platform/http/index.js';
import { AUDIT_ACTIONS } from '../../audit.actions.js';

export const auditActionSchema = z.enum(AUDIT_ACTIONS);

// Rota 25: GET /v1/team/audit
// Formato errado (ação desconhecida, uuid ou data malformados, cursor ilegível): 400. Regra quebrada (from > to, mais de 366 dias): 422.
export const auditQuerySchema = z.object({
  action: auditActionSchema.optional(),
  actorId: z.uuid().optional(),
  subjectId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(), // exclusivo
  cursor: cursorSchema.optional(),
  limit: pageLimitSchema,
});
export const auditItemSchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  action: auditActionSchema,
  actorUserId: z.uuid().nullable(),
  actorName: z.string().nullable(), // nulo = sistema ou operador
  objectType: z.string().nullable(),
  objectId: z.uuid().nullable(),
  subjectUserId: z.uuid().nullable(),
  subjectName: z.string().nullable(), // acréscimo: "sobre quem" sem uma chamada por linha
  meta: z.record(z.string(), z.unknown()), // já validado na gravação (esquemas fechados, sem e-mail nem texto livre)
});
export const auditPageSchema = z.object({
  items: z.array(auditItemSchema),
  nextCursor: z.string().nullable(),
});

export class AuditQueryDto extends createZodDto(auditQuerySchema) {}
