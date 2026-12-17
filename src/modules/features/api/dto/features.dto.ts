import { z } from 'zod';

// Rota 104: GET /v1/features (HIST-ET-010). Chaves gerais, iguais para todas as equipes; só o operador as muda.
export const featuresResponseSchema = z.object({ realPhotoAi: z.boolean(), bodyFatEstimate: z.boolean() });
