import { toStrictSchema } from '../contracts/to-strict-schema.js';
import { MealEstimate } from '../contracts/meal.js';
import type { AiResult } from './ai-gateway.js';
import { PROVIDER_PRIVACY } from './chat-body.js';
import { assertClean } from './pii-guard.js';

// HIST-ET-024: corpo da análise de refeição. O `fetch` fica em openrouter.client.ts; a resposta é lida pelo OpenRouterGateway.

export const MEAL_SYSTEM_PROMPT =
  'Você estima alimentos, calorias e macronutrientes de uma foto de refeição. Responda só no formato pedido. Se não houver comida na imagem, devolva uma lista com um item "Sem comida identificada" e margem 100.';
export const MEAL_USER_TEXT = 'Estime os alimentos desta refeição.';
/** Tempo máximo de uma chamada de análise. */
export const MEAL_CALL_TIMEOUT_MS = 60_000;

let strictSchema: Record<string, unknown> | undefined;
/** Esquema estrito da estimativa (calculado uma vez). */
export const mealStrictSchema = (): Record<string, unknown> => (strictSchema ??= toStrictSchema(MealEstimate));

/**
 * Corpo da chamada. Lista fechada: modelo, as duas mensagens fixas, uma imagem, formato estrito e as opções de privacidade.
 * Descrição da refeição, nome, e-mail, data de nascimento e ids do aluno nunca entram aqui. `usage.include` pede o custo na resposta (L-102).
 */
export function buildMealBody(model: string, imageJpegBase64: string, schema: object) {
  return {
    model,
    messages: [
      { role: 'system', content: MEAL_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: MEAL_USER_TEXT },
          // Formato de imagem do endpoint de chat (`/chat/completions`): `image_url` é um objeto com `url`.
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageJpegBase64}` } },
        ],
      },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'meal', strict: true, schema } },
    provider: { ...PROVIDER_PRIVACY },
    max_tokens: 800,
    temperature: 0.2,
    usage: { include: true },
  };
}
export type MealBody = ReturnType<typeof buildMealBody>;

const IMAGE_MARK = '<imagem>';
const SYSTEM_MARK = '<texto-fixo-sistema>';
const USER_MARK = '<texto-fixo-usuario>';

/**
 * Texto que o PiiGuard confere. A imagem são bytes (não texto do aluno) e os dois textos fixos são constantes do código: só eles são trocados
 * por marcas, e só quando são exatamente os valores do código. Qualquer outro texto (campo a mais, texto alterado) é conferido como foi escrito.
 * Sem isso, uma descrição curta como "refeição" casaria com o próprio texto fixo e a análise falharia sempre.
 */
export function mealGuardView(body: unknown): string {
  return JSON.stringify(body, function (this: unknown, key: string, value: unknown) {
    if (key === 'url' && typeof value === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/]*={0,2}$/.test(value)) return IMAGE_MARK;
    if (key === 'content' && value === MEAL_SYSTEM_PROMPT) return SYSTEM_MARK;
    if (key === 'text' && value === MEAL_USER_TEXT) return USER_MARK;
    return value;
  });
}

/** Última barreira antes do envio do corpo de refeição. Lança PiiLeakError. */
export function assertMealBodyClean(body: unknown, forbidden: string[]): void {
  assertClean(mealGuardView(body), forbidden);
}

/** Lê o `content` da resposta. `null` = fora do formato (`AI_INVALID_OUTPUT`). */
export function parseMealContent(content: unknown): MealEstimate | null {
  const r = MealEstimate.safeParse(content);
  return r.success ? r.data : null;
}

/** Esqueleto que a HIST-ET-026 (gordura corporal) completa. */
export function notImplementedAi<T>(): AiResult<T> {
  return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['NOT_IMPLEMENTED'] } };
}
