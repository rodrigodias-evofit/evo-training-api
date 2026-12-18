import { z } from 'zod';

// HIST-ET-024: contrato da estimativa de refeição. Os nomes `MealAiRequest` e `MealEstimate` vêm da HIST-ET-012 e ficam.

/** Pedido fechado: só a imagem JPEG em base64. Nenhum texto do aluno (descrição, nome, data) entra aqui. */
export const MealAiRequestSchema = z.strictObject({ imageJpegBase64: z.string().min(4).max(16_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) });
export type MealAiRequest = z.infer<typeof MealAiRequestSchema>;

/** Resposta da IA. Passa por `MealEstimate.parse`: fora do formato, a falha é `AI_INVALID_OUTPUT`. */
export const MealEstimate = z.object({
  schemaVersion: z.literal(1),
  foods: z
    .array(z.object({ name: z.string().min(1).max(80), portion: z.string().min(1).max(60), kcal: z.number().int().min(0).max(5000) }))
    .min(1)
    .max(15),
  kcal: z.number().int().min(0).max(10000),
  proteinG: z.number().min(0).max(1000),
  carbsG: z.number().min(0).max(1000),
  fatG: z.number().min(0).max(1000),
  marginPct: z.number().int().min(5).max(100),
});
export type MealEstimate = z.infer<typeof MealEstimate>;
