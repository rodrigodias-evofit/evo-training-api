import { z } from 'zod';

// HIST-ET-026: contrato da estimativa de gordura por foto, DESLIGADA. Os nomes `BodyFatRequest` e `BodyFatEstimate` vêm da HIST-ET-012 e ficam.
// O contrato existe só para teste e desenvolvimento com imagem fictícia (`FakeAiGateway.estimateBodyFat`). Nenhum caso de uso o chama:
// a rota 96 responde sempre FEATURE_DISABLED, e não existe tabela de gordura. Ligar exige decisão do dono e parecer jurídico.

/** Pedido fechado: só a imagem JPEG em base64. */
export const BodyFatRequest = z.strictObject({ imageJpegBase64: z.string().min(4).max(16_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) });
export type BodyFatRequest = z.infer<typeof BodyFatRequest>;

/** Resposta: percentual estimado com margem (pontos percentuais) e o aviso fixo de que não é avaliação médica. Campo extra: recusado. */
export const BodyFatEstimate = z.strictObject({
  schemaVersion: z.literal(1),
  valuePct: z.number().min(2).max(70),
  marginPct: z.number().min(0.5).max(20), // pontos percentuais
  disclaimer: z.literal('ESTIMATE_NOT_MEDICAL'),
  estimatedAt: z.iso.datetime(),
  modelVersion: z.string().min(1).max(80),
});
export type BodyFatEstimate = z.infer<typeof BodyFatEstimate>;
