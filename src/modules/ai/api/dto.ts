import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// Rota 24: GET /v1/team/ai-usage?month=AAAA-MM (administrador). Rota 61: GET /v1/ai-requests/:requestId (treinador autor).
export const aiKindSchema = z.enum(['week', 'meal', 'bodyfat_demo']);
export const aiUsageQuerySchema = z.object({ month: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/).optional() });
export const aiUsageByKindSchema = z.object({
  kind: aiKindSchema,
  calls: z.number().int(),
  succeeded: z.number().int(),
  failed: z.number().int(),
  costMicro: z.number().int(),
});
export const aiUsageResponseSchema = z.object({
  month: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/),
  limitMicro: z.number().int(),
  spentMicro: z.number().int(),
  reservedMicro: z.number().int(),
  warn80: z.boolean(),
  byKind: z.array(aiUsageByKindSchema),
});
export const aiRequestParamSchema = z.object({ requestId: z.uuid() });
export const aiRequestStatusSchema = z.object({
  id: z.uuid(),
  kind: aiKindSchema,
  status: z.enum(['queued', 'running', 'succeeded', 'failed']),
  failureCode: z.string().nullable(),
  versionId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

export class AiUsageQueryDto extends createZodDto(aiUsageQuerySchema) {}
export class AiRequestParamDto extends createZodDto(aiRequestParamSchema) {}
