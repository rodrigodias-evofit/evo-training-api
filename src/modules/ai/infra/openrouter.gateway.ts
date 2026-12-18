import { Logger } from '@nestjs/common';
import { assertNoOpenTx } from '../../../platform/tenancy/index.js';
import type { BodyFatEstimate } from '../contracts/bodyfat.js';
import { MealAiRequestSchema, type MealAiRequest, type MealEstimate } from '../contracts/meal.js';
import { toStrictSchema } from '../contracts/to-strict-schema.js';
import { WeekAiRequestSchema, WeekDraftSchema, type WeekAiRequest, type WeekDraft } from '../contracts/week.js';
import { costFromDollars, estimateByTokens } from '../app/cost.js';
import type { AiFailureCode } from '../domain/failures.js';
import type { AiGateway, AiResult, CallCtx, Usage } from './ai-gateway.js';
import { buildChatBody } from './chat-body.js';
import { assertClean } from './pii-guard.js';
import { HttpNetworkError, HttpTimeoutError, postJson, type HttpPost } from './openrouter.client.js';
import { assertMealBodyClean, buildMealBody, MEAL_CALL_TIMEOUT_MS, mealStrictSchema, notImplementedAi, parseMealContent } from './openrouter.meal.js';

export interface OpenRouterConfig {
  nodeEnv: string;
  baseUrl: string;
  apiKey: string;
  modelWeek: string;
  modelVision?: string; // AI_MODEL_VISION (HIST-ET-024); ausente: a análise de refeição responde AI_NO_PROVIDER sem chamar a rede
  priceInMicroPerMtok: number;
  priceOutMicroPerMtok: number;
}

/** Mapa de status HTTP (ou `error.code` de um 200) para a falha estável. */
export function failureForStatus(status: number): AiFailureCode {
  if (status === 400) return 'AI_BAD_REQUEST';
  if (status === 401) return 'AI_PROVIDER_AUTH';
  if (status === 402) return 'AI_PROVIDER_CREDIT';
  if (status === 403) return 'AI_MODERATED';
  if (status === 408) return 'AI_TIMEOUT';
  if (status === 429) return 'AI_RATE_LIMITED';
  if (status === 503) return 'AI_NO_PROVIDER';
  return 'AI_PROVIDER_ERROR'; // 502, outro 5xx, qualquer outro código inesperado
}

const parseRetryAfter = (v: string | null): number | undefined => {
  if (v === null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 3600 ? Math.ceil(n) : undefined;
};
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/**
 * Adaptador do OpenRouter (`POST {baseUrl}/chat/completions`). A chave fica num campo privado e só vai ao cabeçalho de autorização:
 * não entra em erro, em registro nem em resultado. Todo pedido leva as opções de privacidade (sem retenção, sem treino) e passa pelo PiiGuard.
 */
export class OpenRouterGateway implements AiGateway {
  readonly #apiKey: string;
  private readonly log = new Logger('OpenRouterGateway');

  constructor(
    private readonly cfg: Omit<OpenRouterConfig, 'apiKey'>,
    apiKey: string,
    private readonly post: HttpPost = postJson,
  ) {
    this.#apiKey = apiKey;
  }

  toJSON(): Record<string, never> {
    return {}; // nenhuma serialização do objeto leva a chave
  }

  async generateWeek(req: WeekAiRequest, ctx: CallCtx): Promise<AiResult<WeekDraft>> {
    const shape = WeekAiRequestSchema.safeParse(req); // forma fechada: campo a mais no pedido reprova antes de qualquer envio
    if (!shape.success) return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['REQUEST_SHAPE'] } };
    const model = this.cfg.modelWeek;
    const body = buildChatBody(model, req, toStrictSchema(WeekDraftSchema));
    const serialized = JSON.stringify(body);
    assertClean(serialized, ctx.forbidden); // PiiLeakError sobe: é falha de programa, tratada por WeekGenerationService
    assertClean(JSON.stringify(req), ctx.forbidden); // o conteúdo do usuário sem o escape de aspas do corpo
    assertNoOpenTx(this.cfg.nodeEnv, (code) => this.log.warn(code));
    return this.complete(model, serialized, ctx.timeoutMs, (content) => {
      const parsed = WeekDraftSchema.safeParse(content);
      return parsed.success ? parsed.data : null;
    });
  }

  /**
   * HIST-ET-024. Uma imagem JPEG, nenhum texto do aluno. O PiiGuard confere o corpo antes do envio (PiiLeakError sobe para o caso de uso).
   * Tempo limite de 60 s por chamada. A resposta passa por `MealEstimate`: fora do formato, `AI_INVALID_OUTPUT`.
   */
  async analyzeMeal(req: MealAiRequest, ctx: CallCtx): Promise<AiResult<MealEstimate>> {
    if (!MealAiRequestSchema.safeParse(req).success) return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['REQUEST_SHAPE'] } };
    const model = this.cfg.modelVision;
    if (!model) return { ok: false, failure: { code: 'AI_NO_PROVIDER', reasons: ['NO_VISION_MODEL'] } }; // nada saiu: custo 0
    const body = buildMealBody(model, req.imageJpegBase64, mealStrictSchema());
    assertMealBodyClean(body, ctx.forbidden);
    assertNoOpenTx(this.cfg.nodeEnv, (code) => this.log.warn(code));
    return this.complete(model, JSON.stringify(body), Math.min(ctx.timeoutMs, MEAL_CALL_TIMEOUT_MS), parseMealContent);
  }

  /** Envio e leitura comuns: mapa de status, custo (L-102), erro dentro de 200 e `content` em JSON lido por `parse` (`null` = fora do formato). */
  private async complete<T>(model: string, serialized: string, timeoutMs: number, parse: (content: unknown) => T | null): Promise<AiResult<T>> {
    const started = performance.now();
    const usage = (over: Partial<Usage> = {}): Usage => ({
      provider: 'openrouter', model, tokensIn: null, tokensOut: null, costMicro: 0n, costEstimated: false, latencyMs: Math.round(performance.now() - started), attempts: 1, ...over,
    });
    const fail = (code: AiFailureCode, extra: { retryAfterSec?: number; reasons?: string[] } = {}, u?: Usage): AiResult<T> => ({
      ok: false, failure: { code, ...extra }, usage: u ?? usage(),
    });
    const invalid = (u: Usage): AiResult<T> => ({ ok: false, failure: { code: 'AI_INVALID_OUTPUT', reasons: ['SCHEMA'] }, usage: u });

    let res;
    try {
      res = await this.post(`${this.cfg.baseUrl}/chat/completions`, {
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.#apiKey}` },
        body: serialized,
        timeoutMs,
      });
    } catch (e) {
      // O pedido saiu e não sabemos se foi cobrado: custo desconhecido, e o acerto cobra a reserva (L-102). O limite de gasto nunca é subestimado.
      const unknown = usage({ costMicro: null, costEstimated: true });
      if (e instanceof HttpTimeoutError) return fail('AI_TIMEOUT', {}, unknown);
      this.log.warn(`AI_CALL errorCode=${e instanceof HttpNetworkError ? 'HTTP_NETWORK' : 'HTTP_OTHER'}`);
      if (e instanceof HttpNetworkError && !e.answered) return fail('AI_PROVIDER_ERROR'); // a conexão nem trouxe resposta: custo 0
      return fail('AI_PROVIDER_ERROR', {}, unknown);
    }

    if (res.status !== 200) {
      const code = failureForStatus(res.status);
      return fail(code, code === 'AI_RATE_LIMITED' ? { retryAfterSec: parseRetryAfter(res.retryAfter) } : {});
    }

    let json: unknown;
    try {
      json = JSON.parse(res.text);
    } catch {
      return invalid(usage({ costMicro: null, costEstimated: true })); // resposta chegou e não é JSON: cobra a reserva
    }
    if (!isRecord(json)) return invalid(usage({ costMicro: null, costEstimated: true }));

    const u = isRecord(json.usage) ? json.usage : {};
    const tokensIn = num(u.prompt_tokens);
    const tokensOut = num(u.completion_tokens);
    let costMicro = costFromDollars(u.cost);
    let costEstimated = false;
    if (costMicro === null) {
      costMicro = estimateByTokens(tokensIn, tokensOut, this.cfg.priceInMicroPerMtok, this.cfg.priceOutMicroPerMtok);
      costEstimated = true; // sem custo informado: estimado por tokens, ou nulo (o acerto cobra a reserva)
    }
    const used = usage({ tokensIn, tokensOut, costMicro, costEstimated });

    if (isRecord(json.error)) {
      const raw = json.error.code;
      const status = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{3}$/.test(raw) ? Number(raw) : 500;
      const code = failureForStatus(status);
      return fail(code, {}, usage({ tokensIn, tokensOut, costMicro: costFromDollars(u.cost) ?? 0n })); // erro com custo informado: vale o informado
    }

    const choice = Array.isArray(json.choices) && isRecord(json.choices[0]) ? json.choices[0] : null;
    const message = choice && isRecord(choice.message) ? choice.message : null;
    if (!choice || !message || choice.finish_reason === 'length' || typeof message.content !== 'string') return invalid(used);
    let content: unknown;
    try {
      content = JSON.parse(message.content);
    } catch {
      return invalid(used);
    }
    const parsed = parse(content);
    if (parsed === null) return invalid(used);
    return { ok: true, data: parsed, usage: used };
  }

  estimateBodyFat(): Promise<AiResult<BodyFatEstimate>> {
    return Promise.resolve(notImplementedAi<BodyFatEstimate>());
  }
}
