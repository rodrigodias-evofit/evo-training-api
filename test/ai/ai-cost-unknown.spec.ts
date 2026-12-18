// Auditoria final (fix/ia-limites), achados 3 e 4: uma reserva por tentativa de custo desconhecido, e exceção genérica do gateway
// cobrada como custo desconhecido (L-102).
import { describe, expect, it } from 'vitest';
import { AnalyzeMealUseCase } from '../../src/modules/ai/app/analyze-meal.js';
import { settleCostOf, sumUsage } from '../../src/modules/ai/app/cost.js';
import { WeekGenerationService } from '../../src/modules/ai/app/generate-week.service.js';
import { buildWeekRequest } from '../../src/modules/ai/app/week-request.js';
import type { AiGateway, Usage } from '../../src/modules/ai/infra/ai-gateway.js';
import { PiiLeakError } from '../../src/modules/ai/infra/pii-guard.js';
import { SystemClock } from '../../src/platform/clock/index.js';
import { parseEnv } from '../../src/platform/config/index.js';
import { gradientJpeg } from '../support/fake-image.js';
import { TEST_AUTH_HMAC_KEY } from '../support/env.js';
import { realValidator, weekInput } from './helpers.js';

const u = (over: Partial<Usage> = {}): Usage => ({ provider: 'p', model: 'm', tokensIn: null, tokensOut: null, costMicro: null, costEstimated: true, latencyMs: 1, attempts: 1, ...over });
describe('achado 3: uma reserva por tentativa de custo desconhecido', () => {
  it('duas tentativas de custo desconhecido cobram duas reservas', () => {
    expect(settleCostOf(sumUsage([u(), u()], { provider: 'p', model: 'm' }))).toEqual({ costMicro: 0n, reserveCharges: 2, estimated: true });
  });
  it('uma desconhecida e uma com custo informado: o informado mais uma reserva', () => {
    expect(settleCostOf(sumUsage([u({ costMicro: 700n, costEstimated: false }), u()], { provider: 'p', model: 'm' }))).toEqual({ costMicro: 700n, reserveCharges: 1, estimated: true });
  });
  it('a soma de somas mantém a contagem', () => {
    const inner = sumUsage([u(), u({ costMicro: 5n, costEstimated: false })], { provider: 'p', model: 'm' });
    expect(settleCostOf(sumUsage([inner, u()], { provider: 'p', model: 'm' }))).toEqual({ costMicro: 5n, reserveCharges: 2, estimated: true });
  });
  it('sem chamada desconhecida nada muda: custo informado, ou 0 para pedido que não saiu', () => {
    expect(settleCostOf(sumUsage([u({ costMicro: 300n, costEstimated: false }), u({ costMicro: 0n, costEstimated: false })], { provider: 'p', model: 'm' }))).toEqual({ costMicro: 300n, reserveCharges: 0, estimated: false });
    expect(settleCostOf(undefined)).toEqual({ costMicro: 0n, reserveCharges: 0, estimated: false });
    expect(settleCostOf(u())).toEqual({ costMicro: 0n, reserveCharges: 1, estimated: true });
  });
});

const env = parseEnv({ DATABASE_URL: 'postgresql://x', AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY });
const throwing = (err: () => Error): AiGateway & { calls: number } => {
  const gw = {
    calls: 0,
    generateWeek: async () => { gw.calls++; throw err(); },
    analyzeMeal: async () => { gw.calls++; throw err(); },
    estimateBodyFat: async () => { throw new Error('não usado'); },
  };
  return gw;
};
describe('achado 4: exceção genérica do gateway cobra a reserva (L-102)', () => {
  const weekRun = async (gw: AiGateway) => {
    const { request, aliases: al } = buildWeekRequest(weekInput());
    return new WeekGenerationService(gw, env, new SystemClock()).generate({
      req: request, aliases: al, base: [], validate: realValidator, forbidden: [], requestId: 'r', tenantId: 't', sleep: async () => undefined,
    });
  };
  const mealRun = async (gw: AiGateway) => {
    const flags = { isEnabled: async () => true };
    return new AnalyzeMealUseCase(flags as never, gw, env, new SystemClock()).run({ imageJpeg: await gradientJpeg(), forbidden: [], requestId: 'r', tenantId: 't' });
  };
  it('semana: duas exceções com Error devolvem uso de custo desconhecido e o acerto cobra duas reservas', async () => {
    const gw = throwing(() => new Error('falha interna'));
    const r = await weekRun(gw);
    expect(gw.calls).toBe(2);
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_PROVIDER_ERROR' }, usage: { costMicro: null, costEstimated: true, attempts: 2 } });
    expect(settleCostOf(r.usage)).toEqual({ costMicro: 0n, reserveCharges: 2, estimated: true });
  });
  it('refeição: duas exceções com Error devolvem uso de custo desconhecido e o acerto cobra duas reservas', async () => {
    const gw = throwing(() => new Error('falha interna'));
    const r = await mealRun(gw);
    expect(gw.calls).toBe(2);
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_PROVIDER_ERROR' }, usage: { costMicro: null, costEstimated: true, attempts: 2 } });
    expect(settleCostOf(r.usage)).toEqual({ costMicro: 0n, reserveCharges: 2, estimated: true });
  });
  it('PiiLeakError continua sem custo: nada saiu', async () => {
    const w = await weekRun(throwing(() => new PiiLeakError()));
    expect(w.usage).toBeUndefined();
    const m = await mealRun(throwing(() => new PiiLeakError()));
    expect(m.usage).toBeUndefined();
  });
});
