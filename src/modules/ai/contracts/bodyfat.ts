import { z } from 'zod';

// Tipos mínimos. A HIST-ET-026 substitui o conteúdo e mantém os nomes exportados.
export const BodyFatRequestSchema = z.strictObject({ imageJpegBase64: z.string() });
export type BodyFatRequest = z.infer<typeof BodyFatRequestSchema>;
export const BodyFatEstimateSchema = z.strictObject({ valuePct: z.number(), marginPct: z.number() });
export type BodyFatEstimate = z.infer<typeof BodyFatEstimateSchema>;
