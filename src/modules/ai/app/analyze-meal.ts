import { Inject, Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { FLAG_READER, type FlagReader } from '../../../platform/features/index.js';
import { OpenTxDuringExternalCall } from '../../../platform/tenancy/index.js';
import type { MealEstimate } from '../contracts/meal.js';
import { AI_GATEWAY, type AiFailure, type AiGateway, type AiResult, type FakeScenario, type Usage } from '../infra/ai-gateway.js';
import { MEAL_CALL_TIMEOUT_MS } from '../infra/openrouter.meal.js';
import { PiiLeakError } from '../infra/pii-guard.js';
import { sumUsage, unknownCostUsage } from './cost.js';

export interface AnalyzeMealInput {
  /** Bytes JPEG já reprocessados pelo módulo `media` (sem metadado). */
  imageJpeg: Buffer;
  /** Nome, e-mail, telefone e nascimento do aluno e a descrição da refeição: nada disso pode ir no corpo. */
  forbidden: string[];
  requestId: string;
  tenantId: string;
  scenario?: FakeScenario | FakeScenario[]; // só com AI_PROVIDER=fake
}
export type MealAnalysisResult = AiResult<MealEstimate> | { ok: false; failure: { code: 'FEATURE_DISABLED' }; usage?: undefined };

/** Falhas em que uma segunda chamada pode dar certo sem cobrar à toa. As demais voltam direto. */
const RETRY_ON = new Set(['AI_INVALID_OUTPUT', 'AI_PROVIDER_ERROR']);
const MIN_RETRY_MS = 1000;

/** JPEG (FFD8) sem segmento APP1 (EXIF, XMP) nem APP13 (IPTC) antes do início da imagem. Bytes fora do formato: `false`. */
export function isCleanJpeg(b: Buffer): boolean {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return false;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return false;
    const marker = b[i + 1]!;
    if (marker === 0xda) return true; // início da imagem
    if (marker === 0xe1 || marker === 0xed) return false;
    i += 2 + b.readUInt16BE(i + 2);
  }
  return false;
}

/**
 * Única porta do módulo `ai` para foto de refeição (HIST-ET-024). Segunda barreira da chave `real_photo_ai`: lida no momento da chamada,
 * desligada devolve FEATURE_DISABLED sem chamar o gateway (vale também com AI_PROVIDER=fake). Roda FORA de transação.
 * No máximo 2 chamadas, dentro de AI_TIMEOUT_MS_TOTAL; a segunda só para resposta inválida ou erro do fornecedor.
 */
@Injectable()
export class AnalyzeMealUseCase {
  private readonly log = new Logger('AnalyzeMealUseCase');

  constructor(
    @Inject(FLAG_READER) private readonly flags: FlagReader,
    @Inject(AI_GATEWAY) private readonly gateway: AiGateway,
    @Inject(ENV) private readonly env: Env,
    private readonly clock: Clock,
  ) {}

  async run(input: AnalyzeMealInput): Promise<MealAnalysisResult> {
    if (!(await this.flags.isEnabled('real_photo_ai'))) return { ok: false, failure: { code: 'FEATURE_DISABLED' } };
    if (!isCleanJpeg(input.imageJpeg)) return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['IMAGE_NOT_CLEAN_JPEG'] } };
    const req = { imageJpegBase64: input.imageJpeg.toString('base64') };

    const start = this.clock.now().getTime();
    const total = this.env.AI_TIMEOUT_MS_TOTAL;
    const left = () => total - (this.clock.now().getTime() - start);
    const used: Usage[] = [];
    const fallback = { provider: this.env.AI_PROVIDER, model: this.env.AI_MODEL_VISION ?? 'desconhecido' };
    const failure = (f: AiFailure): MealAnalysisResult => ({ ok: false, failure: f, usage: used.length ? sumUsage(used, fallback) : undefined });

    let last: AiFailure = { code: 'AI_PROVIDER_ERROR' };
    for (const attempt of [1, 2] as const) {
      const timeoutMs = Math.min(attempt === 1 ? this.env.AI_TIMEOUT_MS_ATTEMPT : left(), MEAL_CALL_TIMEOUT_MS, total);
      if (attempt === 2 && timeoutMs < MIN_RETRY_MS) return failure(last);
      let r: AiResult<MealEstimate>;
      try {
        r = await this.gateway.analyzeMeal(req, { requestId: input.requestId, tenantId: input.tenantId, timeoutMs, attempt, forbidden: input.forbidden, scenario: input.scenario });
      } catch (e) {
        if (e instanceof PiiLeakError) {
          this.log.error('AI_CALL errorCode=PII_LEAK_BLOCKED kind=meal'); // nunca o corpo
          return failure({ code: 'AI_BAD_REQUEST', reasons: ['PII_LEAK_BLOCKED'] });
        }
        if (e instanceof OpenTxDuringExternalCall) throw e; // erro de programa: a chamada externa nunca roda dentro de transação
        this.log.error('AI_CALL errorCode=GATEWAY_THROW kind=meal');
        used.push(unknownCostUsage(fallback)); // não se sabe se o pedido saiu: custo desconhecido, o acerto cobra a reserva (L-102)
        last = { code: 'AI_PROVIDER_ERROR' };
        continue;
      }
      if (r.usage) used.push(r.usage);
      if (r.ok) return { ok: true, data: r.data, usage: sumUsage(used, fallback) };
      last = r.failure;
      if (!RETRY_ON.has(r.failure.code)) return failure(r.failure);
    }
    return failure(last);
  }
}
