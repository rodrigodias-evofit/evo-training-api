import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../../../platform/config/index.js';
import { Clock } from '../../../platform/clock/index.js';
import { OpenTxDuringExternalCall } from '../../../platform/tenancy/index.js';
import type { ExerciseAliases } from '../contracts/exercise-aliases.js';
import type { WeekAiRequest, WeekDraft } from '../contracts/week.js';
import { NO_RETRY_FAILURES } from '../domain/failures.js';
import { AI_GATEWAY, type AiFailure, type AiGateway, type AiResult, type FakeScenario, type Usage } from '../infra/ai-gateway.js';
import { PiiLeakError } from '../infra/pii-guard.js';
import { acceptWeekDraft, type BaseItem, type WeekValidator } from './accept-week-draft.js';
import { sumUsage, unknownCostUsage } from './cost.js';

export interface GenerateWeekInput {
  req: WeekAiRequest;
  aliases: ExerciseAliases;
  base: BaseItem[];
  validate: WeekValidator;
  forbidden: string[];
  requestId: string;
  tenantId: string;
  scenario?: FakeScenario | FakeScenario[];
  sleep?: (ms: number) => Promise<void>;
}

const MIN_RETRY_MS = 1000;
/** Só códigos de violação voltam ao fornecedor como dica: nada que a IA escreveu fora desse formato. */
const HINT = /^[A-Z][A-Z0-9_]*(?::[A-Za-z0-9_.-]{1,40})*$/;
const cleanHints = (reasons: string[] | undefined): string[] => [...new Set((reasons ?? []).filter((r) => r.length <= 80 && HINT.test(r)))].slice(0, 30);

/**
 * Fase 2 do caso de uso: chama o gateway FORA de transação (o gateway confere com assertNoOpenTx). No máximo 2 chamadas por pedido,
 * dentro de AI_TIMEOUT_MS_TOTAL. Falha de crédito, moderação, autenticação, sem fornecedor e tempo esgotado não se repetem: repetir só gastaria mais.
 */
@Injectable()
export class WeekGenerationService {
  private readonly log = new Logger('WeekGenerationService');

  constructor(
    @Inject(AI_GATEWAY) private readonly gateway: AiGateway,
    @Inject(ENV) private readonly env: Env,
    private readonly clock: Clock,
  ) {}

  async generate(input: GenerateWeekInput): Promise<AiResult<WeekDraft>> {
    const sleep = input.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const start = this.clock.now().getTime();
    const total = this.env.AI_TIMEOUT_MS_TOTAL;
    const left = () => total - (this.clock.now().getTime() - start);
    const used: Usage[] = [];
    const fallbackModel = { provider: this.env.AI_PROVIDER, model: this.env.AI_MODEL_WEEK ?? 'desconhecido' };
    const usageNow = (): Usage | undefined => (used.length ? sumUsage(used, fallbackModel) : undefined);
    const failure = (f: AiFailure): AiResult<WeekDraft> => ({ ok: false, failure: f, usage: usageNow() });

    let hints: string[] | undefined;
    let last: AiFailure = { code: 'AI_PROVIDER_ERROR' };
    for (const attempt of [1, 2] as const) {
      const timeoutMs = attempt === 1 ? Math.min(this.env.AI_TIMEOUT_MS_ATTEMPT, total) : left();
      if (attempt === 2 && timeoutMs < MIN_RETRY_MS) return failure(last);
      const req: WeekAiRequest = hints?.length ? { ...input.req, retryHints: hints } : input.req;

      let r: AiResult<WeekDraft>;
      try {
        r = await this.gateway.generateWeek(req, {
          requestId: input.requestId, tenantId: input.tenantId, timeoutMs, attempt, forbidden: input.forbidden, scenario: input.scenario,
        });
      } catch (e) {
        if (e instanceof PiiLeakError) {
          this.log.error('AI_CALL errorCode=PII_LEAK_BLOCKED'); // nunca o corpo
          return failure({ code: 'AI_BAD_REQUEST', reasons: ['PII_LEAK_BLOCKED'] });
        }
        if (e instanceof OpenTxDuringExternalCall) throw e; // erro de programa: a chamada externa nunca roda dentro de transação
        this.log.error('AI_CALL errorCode=GATEWAY_THROW');
        used.push(unknownCostUsage(fallbackModel)); // não se sabe se o pedido saiu: custo desconhecido, o acerto cobra a reserva (L-102)
        last = { code: 'AI_PROVIDER_ERROR' };
        if (attempt === 1) continue;
        return failure(last);
      }
      used.push(r.usage ?? { provider: fallbackModel.provider, model: fallbackModel.model, tokensIn: null, tokensOut: null, costMicro: 0n, costEstimated: false, latencyMs: 0, attempts: 1 });

      if (r.ok) {
        const accepted = acceptWeekDraft(r.data, { aliases: input.aliases, base: input.base, validate: input.validate });
        if (accepted.ok) return { ok: true, data: accepted.draft, usage: usageNow()! };
        last = { code: 'AI_INVALID_OUTPUT', reasons: accepted.reasons };
        hints = cleanHints(accepted.reasons);
        continue;
      }
      const f = r.failure;
      if (f.code === 'AI_INVALID_OUTPUT') {
        last = { code: 'AI_INVALID_OUTPUT', reasons: f.reasons ?? ['SCHEMA'] };
        hints = cleanHints(last.reasons);
        continue;
      }
      if ((NO_RETRY_FAILURES as readonly string[]).includes(f.code)) return failure(f);
      last = f;
      if (f.code === 'AI_RATE_LIMITED') {
        const wait = f.retryAfterSec;
        if (attempt === 1 && wait !== undefined && wait <= 20 && left() > wait * 1000 + 5000) {
          await sleep(wait * 1000);
          continue;
        }
        return failure(f);
      }
      if (attempt === 1) continue; // AI_PROVIDER_ERROR: segunda tentativa
      return failure(f);
    }
    // segunda tentativa também inválida: a falha é a da segunda (reasons da segunda)
    return failure(last);
  }
}
