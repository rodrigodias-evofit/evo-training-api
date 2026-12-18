// Critério 7: os 8 cenários do FakeAiGateway e a regra de no máximo 2 chamadas por pedido.
import { describe, expect, it } from 'vitest';
import { SystemClock } from '../../src/platform/clock/index.js';
import { parseEnv } from '../../src/platform/config/index.js';
import { OpenTxDuringExternalCall } from '../../src/platform/tenancy/index.js';
import { TEST_AUTH_HMAC_KEY } from '../support/env.js';
import { WeekGenerationService, type GenerateWeekInput } from '../../src/modules/ai/app/generate-week.service.js';
import { baseItemsOf, buildWeekRequest } from '../../src/modules/ai/app/week-request.js';
import { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import type { AiGateway, AiResult, FakeScenario } from '../../src/modules/ai/infra/ai-gateway.js';
import { buildForbidden } from '../../src/modules/ai/infra/forbidden.js';
import type { WeekDraft } from '../../src/modules/ai/contracts/week.js';
import { realValidator, weekInput } from './helpers.js';

const env = (over: Record<string, string> = {}) => parseEnv({ DATABASE_URL: 'postgresql://x', AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY, ...over });
const noSleep = async () => undefined;
function setup(gw: AiGateway, e = env()) {
  const service = new WeekGenerationService(gw, e, new SystemClock());
  const { request, aliases } = buildWeekRequest(weekInput());
  const input = (over: Partial<GenerateWeekInput> = {}): GenerateWeekInput => ({
    req: request, aliases, base: [], validate: realValidator, forbidden: [], requestId: 'r1', tenantId: 't1', sleep: noSleep, ...over,
  });
  return { service, request, aliases, input };
}
const run = async (plan: FakeScenario | FakeScenario[] | undefined, over: Partial<GenerateWeekInput> = {}) => {
  const fake = new FakeAiGateway({ costMicro: 1000n });
  const s = setup(fake);
  const r = await s.service.generate(s.input({ scenario: plan, ...over }));
  return { r, fake };
};
const failure = (r: AiResult<WeekDraft>) => (r.ok ? null : r.failure);

describe('cenários do FakeAiGateway', () => {
  it('sem cenário: sucesso com 1 chamada', async () => {
    const { r, fake } = await run(undefined);
    expect(r.ok).toBe(true);
    expect(fake.calls).toBe(1);
  });
  it.each(['invalid_json', 'unmarked_change', 'forbidden_exercise'] as const)('%s nas duas tentativas: AI_INVALID_OUTPUT com 2 chamadas e soma do custo', async (sc) => {
    const { r, fake } = await run([sc, sc]);
    expect(failure(r)?.code).toBe('AI_INVALID_OUTPUT');
    expect(fake.calls).toBe(2);
    expect(r.usage).toMatchObject({ attempts: 2, costMicro: 2000n, tokensIn: 2000 });
  });
  it.each(['invalid_json', 'unmarked_change', 'forbidden_exercise'] as const)('%s só na primeira: sucesso na segunda, e a segunda chamada leva retryHints', async (sc) => {
    const { r, fake } = await run([sc]);
    expect(r.ok).toBe(true);
    expect(fake.calls).toBe(2);
    expect(fake.requests[0]!.retryHints).toBeUndefined();
    expect(fake.requests[1]!.retryHints?.length).toBeGreaterThan(0);
    for (const h of fake.requests[1]!.retryHints!) expect(h).toMatch(/^[A-Z][A-Z0-9_]*(:[A-Za-z0-9_.-]+)*$/);
  });
  it('unmarked_change com semana base: a carga da base muda sem marca e reprova', async () => {
    const fake = new FakeAiGateway();
    const first = await fake.generateWeek(buildWeekRequest(weekInput()).request, { requestId: 'r', tenantId: 't', timeoutMs: 1000, attempt: 1, forbidden: [] });
    if (!first.ok) throw new Error('falhou');
    const s = setup(fake);
    const req = { ...s.request, baseWeek: first.data };
    const r = await s.service.generate(s.input({ req, base: baseItemsOf(req), scenario: ['unmarked_change', 'unmarked_change'] }));
    expect(failure(r)).toMatchObject({ code: 'AI_INVALID_OUTPUT' });
    expect(failure(r)?.reasons?.[0]).toMatch(/^UNMARKED_CHANGE:/);
  });
  it('timeout: AI_TIMEOUT com 1 chamada', async () => {
    const { r, fake } = await run('timeout');
    expect(failure(r)?.code).toBe('AI_TIMEOUT');
    expect(fake.calls).toBe(1);
  });
  it('http_402: AI_PROVIDER_CREDIT com 1 chamada', async () => {
    const { r, fake } = await run('http_402');
    expect(failure(r)?.code).toBe('AI_PROVIDER_CREDIT');
    expect(fake.calls).toBe(1);
  });
  it('http_429 na primeira (retryAfterSec 1): dorme 1 s e a segunda tentativa tem sucesso', async () => {
    const slept: number[] = [];
    const { r, fake } = await run(['http_429'], { sleep: async (ms) => void slept.push(ms) });
    expect(r.ok).toBe(true);
    expect(fake.calls).toBe(2);
    expect(slept).toEqual([1000]);
  });
  it('http_429 nas duas: AI_RATE_LIMITED', async () => {
    const { r, fake } = await run(['http_429', 'http_429']);
    expect(failure(r)).toMatchObject({ code: 'AI_RATE_LIMITED', retryAfterSec: 1 });
    expect(fake.calls).toBe(2);
  });
  it('http_429 com espera longa demais não dorme nem repete', async () => {
    const stub: AiGateway = {
      generateWeek: async () => ({ ok: false, failure: { code: 'AI_RATE_LIMITED', retryAfterSec: 45 } }),
      analyzeMeal: async () => { throw new Error('não usado'); }, estimateBodyFat: async () => { throw new Error('não usado'); },
    };
    let calls = 0;
    const counting: AiGateway = { ...stub, generateWeek: async (...a) => { calls++; return stub.generateWeek(...a); } };
    const s = setup(counting);
    const r = await s.service.generate(s.input({ sleep: async () => { throw new Error('não deve dormir'); } }));
    expect(failure(r)?.code).toBe('AI_RATE_LIMITED');
    expect(calls).toBe(1);
  });
  it('http_503: AI_NO_PROVIDER com 1 chamada', async () => {
    const { r, fake } = await run('http_503');
    expect(failure(r)?.code).toBe('AI_NO_PROVIDER');
    expect(fake.calls).toBe(1);
  });
  it('pii_leak: AI_BAD_REQUEST com 0 envios, sem nova tentativa e sem custo', async () => {
    const fake = new FakeAiGateway({ costMicro: 1000n });
    const s = setup(fake);
    const forbidden = buildForbidden({ athlete: { name: 'Pessoa Exemplo', email: 'pessoa@exemplo.test', phone: null, birthDate: '1990-05-17' }, coach: { name: null, email: null, phone: null, birthDate: null } });
    const r = await s.service.generate(s.input({ scenario: 'pii_leak', forbidden }));
    expect(failure(r)).toEqual({ code: 'AI_BAD_REQUEST', reasons: ['PII_LEAK_BLOCKED'] });
    expect(fake.sent).toBe(0);
    expect(fake.calls).toBe(1);
    expect(r.usage).toBeUndefined();
    expect(JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? 'n' : v))).not.toContain('pessoa@exemplo.test');
  });
  it('forceScenario fixa o cenário quando o CallCtx não traz um', async () => {
    const fake = new FakeAiGateway();
    fake.forceScenario('http_503');
    const s = setup(fake);
    expect(failure(await s.service.generate(s.input()))?.code).toBe('AI_NO_PROVIDER');
    fake.forceScenario();
    expect((await s.service.generate(s.input())).ok).toBe(true);
  });
});

describe('no máximo 2 chamadas por pedido, sem nova tentativa onde repetir só gastaria', () => {
  const stubWith = (results: Array<AiResult<WeekDraft> | Error>) => {
    let calls = 0;
    const gw: AiGateway = {
      generateWeek: async () => {
        await new Promise((res) => setTimeout(res, 5));
        const r = results[Math.min(calls, results.length - 1)]!;
        calls++;
        if (r instanceof Error) throw r;
        return r;
      },
      analyzeMeal: async () => { throw new Error('não usado'); },
      estimateBodyFat: async () => { throw new Error('não usado'); },
    };
    return { gw, calls: () => calls };
  };
  const fail = (code: 'AI_PROVIDER_ERROR' | 'AI_MODERATED' | 'AI_PROVIDER_AUTH' | 'AI_BAD_REQUEST'): AiResult<WeekDraft> => ({ ok: false, failure: { code } });

  it.each(['AI_MODERATED', 'AI_PROVIDER_AUTH', 'AI_BAD_REQUEST'] as const)('%s não se repete', async (code) => {
    const st = stubWith([fail(code), fail(code)]);
    const s = setup(st.gw);
    expect(failure(await s.service.generate(s.input()))?.code).toBe(code);
    expect(st.calls()).toBe(1);
  });
  it('AI_PROVIDER_ERROR repete uma vez; duas quedas devolvem a falha com 2 chamadas, nunca 3', async () => {
    const st = stubWith([fail('AI_PROVIDER_ERROR')]);
    const s = setup(st.gw);
    expect(failure(await s.service.generate(s.input()))?.code).toBe('AI_PROVIDER_ERROR');
    expect(st.calls()).toBe(2);
  });
  it('AI_PROVIDER_ERROR e depois sucesso: 2 chamadas e o uso soma só o que chegou', async () => {
    const fake = new FakeAiGateway({ costMicro: 700n });
    const good = await fake.generateWeek(setup(fake).request, { requestId: 'r', tenantId: 't', timeoutMs: 1000, attempt: 1, forbidden: [] });
    if (!good.ok) throw new Error('falhou');
    const st = stubWith([{ ok: false, failure: { code: 'AI_PROVIDER_ERROR' }, usage: { ...good.usage, costMicro: 0n, tokensIn: null, tokensOut: null } }, good]);
    const s = setup(st.gw);
    const r = await s.service.generate(s.input());
    expect(r.ok).toBe(true);
    expect(st.calls()).toBe(2);
    expect(r.usage).toMatchObject({ attempts: 2, costMicro: 700n });
  });
  it('exceção inesperada do gateway vira AI_PROVIDER_ERROR sem eco da mensagem', async () => {
    const st = stubWith([new Error('detalhe interno com pessoa@exemplo.test')]);
    const s = setup(st.gw);
    const r = await s.service.generate(s.input());
    expect(failure(r)).toEqual({ code: 'AI_PROVIDER_ERROR' });
    expect(JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain('pessoa@');
    expect(r.usage).toMatchObject({ costMicro: null, costEstimated: true, unknownCostCalls: 2 }); // não se sabe se saiu: cobra a reserva por tentativa (L-102)
    expect(st.calls()).toBe(2);
  });
  it('chamada externa com transação aberta é erro de programa e sobe', async () => {
    const st = stubWith([new OpenTxDuringExternalCall()]);
    const s = setup(st.gw);
    await expect(s.service.generate(s.input())).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
  });
  it('a dica da segunda chamada nunca leva texto da IA', async () => {
    const fake = new FakeAiGateway();
    const s = setup(fake);
    const bad = (await fake.generateWeek(s.request, { requestId: 'r', tenantId: 't', timeoutMs: 1000, attempt: 1, forbidden: [] })) as Extract<AiResult<WeekDraft>, { ok: true }>;
    bad.data.days[0]!.blocks[1]!.items[0]!.exercise = 'joao@exemplo.test escreveu isto';
    fake.reset();
    const st = stubWith([bad, bad]);
    let hint: string[] | undefined;
    const spy: AiGateway = { ...st.gw, generateWeek: async (req, ctx) => { hint = req.retryHints; return st.gw.generateWeek(req, ctx); } };
    const r = await setup(spy).service.generate(s.input());
    expect(failure(r)?.code).toBe('AI_INVALID_OUTPUT');
    expect(hint).toEqual(['FORBIDDEN_EXERCISE:INVALID']);
  });
  it('sem tempo restante para a segunda tentativa, devolve a primeira falha', async () => {
    const st = stubWith([fail('AI_PROVIDER_ERROR')]);
    const s = setup(st.gw, env({ AI_TIMEOUT_MS_TOTAL: '1000', AI_TIMEOUT_MS_ATTEMPT: '1000' }));
    await new Promise((r) => setTimeout(r, 5));
    expect(failure(await s.service.generate(s.input()))?.code).toBe('AI_PROVIDER_ERROR');
    expect(st.calls()).toBe(1);
  });
});
