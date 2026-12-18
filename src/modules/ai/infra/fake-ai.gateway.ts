import { assertNoOpenTx } from '../../../platform/tenancy/index.js';
import { BodyFatRequest, type BodyFatEstimate } from '../contracts/bodyfat.js';
import { MealAiRequestSchema, type MealAiRequest, type MealEstimate } from '../contracts/meal.js';
import { toStrictSchema } from '../contracts/to-strict-schema.js';
import { DayFocus, WeekAiRequestSchema, WeekDraftSchema, type WeekAiRequest, type WeekDraft } from '../contracts/week.js';
import type { AiFailureCode } from '../domain/failures.js';
import type { AiGateway, AiResult, CallCtx, FakeScenario, Usage } from './ai-gateway.js';
import { buildChatBody } from './chat-body.js';
import { assertMealBodyClean, buildMealBody, mealStrictSchema } from './openrouter.meal.js';
import { assertClean } from './pii-guard.js';

export interface FakeOptions {
  nodeEnv?: string;
  costMicro?: bigint | null; // custo de cada chamada que "chega"; padrão 0
  latencyMs?: number;
  model?: string;
}

type Item = WeekDraft['days'][number]['blocks'][number]['items'][number];
type Block = WeekDraft['days'][number]['blocks'][number];

const FOCUS = DayFocus.options;
const noParams = { minutes: null, rounds: null, step: null, everyMin: null, times: null };
const item = (exercise: string, over: Partial<Item> = {}): Item => ({
  exercise, sets: null, reps: null, perSide: false, durationSec: null, distanceM: null, calories: null, load: { kind: 'none', value: null }, change: null, ...over,
});

/**
 * Semana determinística só com ids curtos de `req.allowed`. Sem semana base: `daysPerWeek` dias (de 1 a 7), cada um com aquecimento,
 * força, metcon e volta à calma; nenhum exercício fora do aquecimento repete em mais de 2 dias nem em 3 dias seguidos
 * (cada exercício aparece em um só dia enquanto a lista permitida tiver ao menos um exercício por vaga).
 * Com semana base: devolve a própria base, sem mudança de carga (passa no aceite por construção).
 */
export function fakeWeek(req: WeekAiRequest): WeekDraft {
  if (req.baseWeek) return JSON.parse(JSON.stringify(req.baseWeek)) as WeekDraft;
  const ids = req.allowed.map((a) => a.id);
  const days = Math.min(Math.max(req.daysPerWeek, 1), 7);
  const marked = new Set(req.oneRmFor);
  const perDay = Math.max(1, Math.min(5, Math.floor(ids.length / days)));
  const out: WeekDraft = { schemaVersion: 1, days: [] };
  let cursor = 0;
  const take = (n: number): string[] => {
    const r: string[] = [];
    for (let i = 0; i < n && ids.length > 0; i++) r.push(ids[cursor++ % ids.length]!);
    return r;
  };
  for (let d = 1; d <= days; d++) {
    const work = take(perDay);
    const strength = work.slice(0, Math.max(1, Math.min(2, work.length)));
    const metcon = work.slice(strength.length);
    const blocks: Block[] = [];
    if (ids.length > 0) blocks.push({ part: 1, kind: 'warmup', format: null, formatParams: noParams, items: [item(ids[(d - 1) % ids.length]!, { durationSec: 300 })] });
    blocks.push({
      part: 1, kind: 'strength', format: null, formatParams: noParams,
      items: strength.map((id) => item(id, { sets: 4, reps: 5, load: marked.has(id) ? { kind: 'pct_1rm', value: 70 } : { kind: 'rpe', value: 7 } })),
    });
    if (metcon.length > 0) {
      blocks.push({ part: 1, kind: 'metcon', format: 'amrap', formatParams: { ...noParams, minutes: 12 }, items: metcon.map((id) => item(id, { reps: 10 })) });
    }
    out.days.push({ dayIndex: d, focus: FOCUS[(d - 1) % FOCUS.length]!, parts: 1, blocks });
  }
  return out;
}

/**
 * Gateway de teste e de desenvolvimento (AI_PROVIDER=fake). Nunca chama a rede nem lê chave. Passa pelas mesmas barreiras do gateway real:
 * forma fechada do pedido, corpo montado por buildChatBody, PiiGuard e assertNoOpenTx.
 */
export class FakeAiGateway implements AiGateway {
  /** Chamadas recebidas (inclui as barradas antes do envio) e chamadas que passaram pelo guarda ("enviadas"). */
  calls = 0;
  sent = 0;
  readonly sentBodies: string[] = []; // o texto exato que o gateway real enviaria; só para teste
  readonly requests: WeekAiRequest[] = [];
  private plan: FakeScenario | FakeScenario[] | undefined;

  constructor(private readonly opts: FakeOptions = {}) {}

  /** Fixa o cenário das próximas chamadas quando o CallCtx não traz um. `forceScenario()` sem argumento limpa. */
  forceScenario(plan?: FakeScenario | FakeScenario[]): void {
    this.plan = plan;
  }
  reset(): void {
    this.calls = 0;
    this.sent = 0;
    this.sentBodies.length = 0;
    this.requests.length = 0;
    this.plan = undefined;
  }

  private scenarioFor(ctx: CallCtx): FakeScenario | undefined {
    const plan = ctx.scenario ?? this.plan;
    if (plan === undefined) return undefined;
    return Array.isArray(plan) ? plan[ctx.attempt - 1] : plan;
  }

  private usage(model: string, over: Partial<Usage> = {}): Usage {
    const costMicro = this.opts.costMicro === undefined ? 0n : this.opts.costMicro;
    return {
      provider: 'fake', model, tokensIn: 1000, tokensOut: 2000, costMicro, costEstimated: costMicro === null, latencyMs: this.opts.latencyMs ?? 5, attempts: 1, ...over,
    };
  }

  async generateWeek(req: WeekAiRequest, ctx: CallCtx): Promise<AiResult<WeekDraft>> {
    this.calls += 1;
    this.requests.push(structuredClone(req));
    const model = this.opts.model ?? 'fake-week-v1';
    const scenario = this.scenarioFor(ctx);
    const shape = WeekAiRequestSchema.safeParse(req);
    if (!shape.success) return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['REQUEST_SHAPE'] } };

    const body = buildChatBody(model, scenario === 'pii_leak' ? { ...req, leak: ctx.forbidden[0] ?? 'vazamento@exemplo.test' } : req, toStrictSchema(WeekDraftSchema));
    const serialized = JSON.stringify(body);
    assertClean(serialized, ctx.forbidden); // pii_leak: lança PiiLeakError e nada é "enviado"
    assertClean(JSON.stringify(req), ctx.forbidden);
    assertNoOpenTx(this.opts.nodeEnv ?? 'test');
    this.sent += 1;
    this.sentBodies.push(serialized);

    const failWith = (code: AiFailureCode, extra: { retryAfterSec?: number } = {}): AiResult<WeekDraft> => ({
      ok: false, failure: { code, ...extra }, usage: this.usage(model, { tokensIn: null, tokensOut: null, costMicro: 0n, costEstimated: false }),
    });
    switch (scenario) {
      case 'timeout': return { ok: false, failure: { code: 'AI_TIMEOUT' }, usage: this.usage(model, { tokensIn: null, tokensOut: null, costMicro: null, costEstimated: true }) };
      case 'http_402': return failWith('AI_PROVIDER_CREDIT');
      case 'http_429': return failWith('AI_RATE_LIMITED', { retryAfterSec: 1 });
      case 'http_503': return failWith('AI_NO_PROVIDER');
      case 'invalid_json': return { ok: false, failure: { code: 'AI_INVALID_OUTPUT', reasons: ['SCHEMA'] }, usage: this.usage(model) };
      case 'forbidden_exercise': {
        const w = fakeWeek({ ...req, baseWeek: null });
        const first = w.days[0]?.blocks.find((b) => b.items.length > 0)?.items[0];
        if (first) first.exercise = 'e999';
        return { ok: true, data: w, usage: this.usage(model) };
      }
      case 'unmarked_change': {
        const w = fakeWeek(req);
        const items = w.days.flatMap((d) => d.blocks).flatMap((b) => b.items);
        const target = req.baseWeek ? items.find((i) => i.load.kind !== 'none' && i.load.value !== null) : undefined;
        if (target && target.load.value !== null) target.load.value += 5; // muda a carga da base sem marcar `change`
        else if (items[0]) items[0].change = { field: 'rpe', from: 7, to: 8 }; // mudança marcada sem item igual na base, ou sem mudança de fato
        return { ok: true, data: w, usage: this.usage(model) };
      }
      default:
        return { ok: true, data: fakeWeek(req), usage: this.usage(model) };
    }
  }

  /**
   * HIST-ET-024. Para qualquer imagem: arroz, feijão e frango grelhado, 465 kcal, margem 25%. Passa pelas mesmas barreiras do adaptador real
   * (forma fechada do pedido, corpo de `buildMealBody`, PiiGuard e assertNoOpenTx). Cenários: os mesmos da semana.
   */
  async analyzeMeal(req: MealAiRequest, ctx: CallCtx): Promise<AiResult<MealEstimate>> {
    this.calls += 1;
    const model = this.opts.model ?? 'fake-vision-v1';
    const scenario = this.scenarioFor(ctx);
    if (!MealAiRequestSchema.safeParse(req).success) return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['REQUEST_SHAPE'] } };
    const base = buildMealBody(model, req.imageJpegBase64, mealStrictSchema());
    const body = scenario === 'pii_leak' ? { ...base, leak: ctx.forbidden[0] ?? 'vazamento@exemplo.test' } : base;
    assertMealBodyClean(body, ctx.forbidden); // pii_leak: lança PiiLeakError e nada é "enviado"
    assertNoOpenTx(this.opts.nodeEnv ?? 'test');
    this.sent += 1;
    this.sentBodies.push(JSON.stringify(body));

    const failWith = (code: AiFailureCode, extra: { retryAfterSec?: number } = {}): AiResult<MealEstimate> => ({
      ok: false, failure: { code, ...extra }, usage: this.usage(model, { tokensIn: null, tokensOut: null, costMicro: 0n, costEstimated: false }),
    });
    switch (scenario) {
      case 'timeout': return { ok: false, failure: { code: 'AI_TIMEOUT' }, usage: this.usage(model, { tokensIn: null, tokensOut: null, costMicro: null, costEstimated: true }) };
      case 'http_402': return failWith('AI_PROVIDER_CREDIT');
      case 'http_429': return failWith('AI_RATE_LIMITED', { retryAfterSec: 1 });
      case 'http_503': return failWith('AI_NO_PROVIDER');
      case 'invalid_json': return { ok: false, failure: { code: 'AI_INVALID_OUTPUT', reasons: ['SCHEMA'] }, usage: this.usage(model) };
      default:
        return {
          ok: true,
          data: {
            schemaVersion: 1,
            foods: [
              { name: 'Arroz', portion: '4 colheres de sopa', kcal: 200 },
              { name: 'Feijão', portion: '1 concha', kcal: 100 },
              { name: 'Frango grelhado', portion: '1 filé', kcal: 165 },
            ],
            kcal: 465, proteinG: 38, carbsG: 52, fatG: 9, marginPct: 25,
          },
          usage: this.usage(model),
        };
    }
  }

  /**
   * HIST-ET-026: só para teste e desenvolvimento com imagem fictícia. Nenhum caso de uso chama este método (a rota 96 está desligada).
   * Pedido fora do contrato: AI_BAD_REQUEST. Resposta fixa, dentro de `BodyFatEstimate`.
   */
  async estimateBodyFat(req: BodyFatRequest): Promise<AiResult<BodyFatEstimate>> {
    if (!BodyFatRequest.safeParse(req).success) return { ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['SCHEMA'] } };
    const model = this.opts.model ?? 'fake-bodyfat-v1';
    return {
      ok: true,
      data: { schemaVersion: 1, valuePct: 18.5, marginPct: 4, disclaimer: 'ESTIMATE_NOT_MEDICAL', estimatedAt: new Date().toISOString(), modelVersion: model },
      usage: this.usage(model),
    };
  }
}
