import type { BodyFatEstimate, BodyFatRequest } from '../contracts/bodyfat.js';
import type { MealAiRequest, MealEstimate } from '../contracts/meal.js';
import type { WeekAiRequest, WeekDraft } from '../contracts/week.js';
import type { AiFailureCode } from '../domain/failures.js';

export type { AiFailureCode };
export type FakeScenario = 'invalid_json' | 'unmarked_change' | 'forbidden_exercise' | 'timeout' | 'http_402' | 'http_429' | 'http_503' | 'pii_leak';

/**
 * Uso de uma chamada (ou da soma das chamadas de um pedido).
 * `costMicro: null` com `costEstimated: true` quer dizer "o pedido saiu, mas o custo é desconhecido" (resposta sem custo, tempo esgotado ou queda no meio): o acerto cobra uma reserva por chamada assim (cost.ts).
 */
export interface Usage {
  provider: string;
  model: string;
  tokensIn: number | null;
  tokensOut: number | null;
  costMicro: bigint | null;
  costEstimated: boolean;
  latencyMs: number;
  attempts: number;
  /** Só na soma de chamadas (`sumUsage`): quantas chamadas saíram com custo desconhecido. Ausente = 1 se `costMicro` é nulo e estimado, senão 0. */
  unknownCostCalls?: number;
  /** Só na soma com custo desconhecido: o custo informado das outras chamadas, que o acerto soma às reservas. */
  knownCostMicro?: bigint;
}
export interface AiFailure {
  code: AiFailureCode;
  retryAfterSec?: number;
  reasons?: string[];
}
export type AiResult<T> = { ok: true; data: T; usage: Usage } | { ok: false; failure: AiFailure; usage?: Usage };
export interface CallCtx {
  requestId: string;
  tenantId: string;
  timeoutMs: number;
  attempt: 1 | 2;
  forbidden: string[]; // montado por buildForbidden(): nome, e-mail, telefone e data de nascimento do aluno E do treinador
  scenario?: FakeScenario | FakeScenario[]; // só com AI_PROVIDER=fake; vetor = um cenário por tentativa; ausente = sem falha
}
export interface AiGateway {
  generateWeek(req: WeekAiRequest, ctx: CallCtx): Promise<AiResult<WeekDraft>>;
  analyzeMeal(req: MealAiRequest, ctx: CallCtx): Promise<AiResult<MealEstimate>>;
  estimateBodyFat(req: BodyFatRequest, ctx: CallCtx): Promise<AiResult<BodyFatEstimate>>;
}
export const AI_GATEWAY = Symbol('AI_GATEWAY');
