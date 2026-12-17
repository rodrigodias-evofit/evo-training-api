import { z } from 'zod';

// Tipos mínimos. A HIST-ET-024 substitui o conteúdo e mantém os nomes exportados.
export const MealAiRequestSchema = z.strictObject({ imageJpegBase64: z.string() });
export type MealAiRequest = z.infer<typeof MealAiRequestSchema>;
export const MealEstimateSchema = z.strictObject({
  foods: z.array(z.strictObject({ name: z.string(), kcal: z.number() })),
  kcal: z.number(),
  proteinG: z.number(),
  carbsG: z.number(),
  fatG: z.number(),
  marginPct: z.number(),
});
export type MealEstimate = z.infer<typeof MealEstimateSchema>;
