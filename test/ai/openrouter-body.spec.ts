// Critério 9: o corpo de toda chamada leva as opções de privacidade; mapa de status; custo; tempo limite. Servidor HTTP local, sem rede.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { als } from '../../src/platform/tenancy/index.js';
import { OpenTxDuringExternalCall } from '../../src/platform/tenancy/index.js';
import { buildWeekRequest } from '../../src/modules/ai/app/week-request.js';
import { buildChatBody, PROVIDER_PRIVACY } from '../../src/modules/ai/infra/chat-body.js';
import { buildForbidden } from '../../src/modules/ai/infra/forbidden.js';
import { OpenRouterGateway } from '../../src/modules/ai/infra/openrouter.gateway.js';
import { PiiLeakError } from '../../src/modules/ai/infra/pii-guard.js';
import { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { completion, json, startProvider, type LocalProvider } from './provider-server.js';
import { sentinelKey, weekInput } from './helpers.js';

let srv: LocalProvider;
const KEY = sentinelKey();
const { request } = buildWeekRequest(weekInput());
const people = {
  athlete: { name: 'Pessoa Exemplo', email: 'pessoa@exemplo.test', phone: '11987654321', birthDate: '1990-05-17' },
  coach: { name: 'Treinador Exemplo', email: 'treinador@exemplo.test', phone: null, birthDate: null },
};
const forbidden = buildForbidden(people);
const ctx = (over: Partial<{ timeoutMs: number }> = {}) => ({ requestId: 'r', tenantId: 't', timeoutMs: over.timeoutMs ?? 5000, attempt: 1 as const, forbidden });
const gateway = (over: Partial<{ priceIn: number; priceOut: number; nodeEnv: string }> = {}) =>
  new OpenRouterGateway(
    { nodeEnv: over.nodeEnv ?? 'test', baseUrl: srv.baseUrl, modelWeek: 'fornecedor/modelo-exemplo', priceInMicroPerMtok: over.priceIn ?? 0, priceOutMicroPerMtok: over.priceOut ?? 0 },
    KEY,
  );
const goodWeek = async () => {
  const r = await new FakeAiGateway().generateWeek(request, { ...ctx(), forbidden: [] });
  if (!r.ok) throw new Error('falhou');
  return r.data;
};

beforeAll(async () => {
  srv = await startProvider(async (_req, res) => json(res, 200, completion(await goodWeek())));
});
afterAll(async () => srv?.close());

describe('corpo da chamada', () => {
  it('toda chamada leva sem retenção, sem treino, parâmetros exigidos, esquema estrito e uso incluído', async () => {
    srv.seen.length = 0;
    await gateway().generateWeek(request, ctx());
    await gateway().generateWeek({ ...request, retryHints: ['SCHEMA'] }, { ...ctx(), attempt: 2 as never });
    expect(srv.seen).toHaveLength(2);
    for (const s of srv.seen) {
      const body = JSON.parse(s.body);
      expect(body.provider).toEqual({ data_collection: 'deny', zdr: true, require_parameters: true, allow_fallbacks: false });
      expect(body.provider.zdr).toBe(true);
      expect(body.provider.data_collection).toBe('deny');
      expect(body.response_format.type).toBe('json_schema');
      expect(body.response_format.json_schema.strict).toBe(true);
      expect(body.usage).toEqual({ include: true });
      expect(body.model).toBe('fornecedor/modelo-exemplo');
      expect(s.url).toBe('/api/v1/chat/completions');
      expect(s.method).toBe('POST');
      expect(s.headers.authorization).toBe(`Bearer ${KEY}`); // a chave só vai no cabeçalho
      expect(s.body).not.toContain(KEY);
      for (const f of forbidden) expect(s.body.toLowerCase()).not.toContain(f.toLowerCase());
      expect(s.body).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      expect(s.body).not.toMatch(/0190a1b2-/); // nenhum id real do catálogo
    }
  });
  it('buildChatBody sempre leva as opções de privacidade (constante única)', () => {
    const b = buildChatBody('m', {}, {});
    expect(b.provider).toEqual(PROVIDER_PRIVACY);
    expect(Object.isFrozen(PROVIDER_PRIVACY)).toBe(false);
    b.provider.zdr = true;
  });
  it('o corpo do FakeAiGateway é o mesmo do real e leva as mesmas opções', async () => {
    const fake = new FakeAiGateway();
    await fake.generateWeek(request, ctx());
    const body = JSON.parse(fake.sentBodies[0]!);
    expect(body.provider).toEqual({ data_collection: 'deny', zdr: true, require_parameters: true, allow_fallbacks: false });
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.usage.include).toBe(true);
  });
  it('pedido com chave a mais é recusado antes de qualquer envio', async () => {
    srv.seen.length = 0;
    const r = await gateway().generateWeek({ ...request, athleteName: 'Pessoa Exemplo' } as never, ctx());
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['REQUEST_SHAPE'] } });
    expect(srv.seen).toHaveLength(0);
  });
  it('dado pessoal no pedido lança PiiLeakError e nada é enviado', async () => {
    srv.seen.length = 0;
    const dirty = { ...request, allowed: [{ ...request.allowed[0]!, pattern: 'pessoa@exemplo.test' }] };
    await expect(gateway().generateWeek(dirty, { ...ctx(), forbidden: [] })).rejects.toBeInstanceOf(PiiLeakError); // pelo e-mail, mesmo sem lista
    const mailName = { ...request, allowed: [{ ...request.allowed[0]!, name: 'pessoa@exemplo.test' }] };
    expect(await gateway().generateWeek(mailName, ctx())).toMatchObject({ ok: false, failure: { reasons: ['REQUEST_SHAPE'] } }); // nome só com letras, números e pontuação simples
    const shaped = { ...request, equipment: ['pessoa@exemplo.test'] };
    expect(await gateway().generateWeek(shaped, ctx())).toMatchObject({ ok: false, failure: { reasons: ['REQUEST_SHAPE'] } }); // a forma fechada barra primeiro
    const named = { ...request, allowed: [{ ...request.allowed[0]!, name: 'Pessoa Exemplo' }] };
    await expect(gateway().generateWeek(named, ctx())).rejects.toBeInstanceOf(PiiLeakError); // pela lista
    expect(srv.seen).toHaveLength(0);
  });
  it('com transação aberta fora de produção lança erro de programa e nada é enviado', async () => {
    srv.seen.length = 0;
    await expect(als.run({ requestId: 'x', inTx: true }, () => gateway().generateWeek(request, ctx()))).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
    expect(srv.seen).toHaveLength(0);
  });
});

describe('resposta e custo', () => {
  it('200 válido: semana, tokens, custo em dólar vira micro', async () => {
    srv.setResponder(async (_r, res) => json(res, 200, completion(await goodWeek())));
    const r = await gateway().generateWeek(request, ctx());
    expect(r.ok).toBe(true);
    expect(r.usage).toMatchObject({ provider: 'openrouter', model: 'fornecedor/modelo-exemplo', tokensIn: 1000, tokensOut: 2000, costMicro: 90000n, costEstimated: false, attempts: 1 });
  });
  it('sem cost informado: estima por tokens e preço (costEstimated)', async () => {
    srv.setResponder(async (_r, res) => json(res, 200, completion(await goodWeek(), { prompt_tokens: 1_000_000, completion_tokens: 500_000 })));
    const r = await gateway({ priceIn: 3_000_000, priceOut: 15_000_000 }).generateWeek(request, ctx());
    expect(r.usage).toMatchObject({ costMicro: 10_500_000n, costEstimated: true });
  });
  it('sem cost, sem tokens e sem preço: custo desconhecido (o acerto cobra a reserva)', async () => {
    srv.setResponder(async (_r, res) => json(res, 200, completion(await goodWeek(), {})));
    const r = await gateway().generateWeek(request, ctx());
    expect(r.ok).toBe(true);
    expect(r.usage).toMatchObject({ costMicro: null, costEstimated: true });
  });
  it.each([
    ['finish_reason length', () => completion({ schemaVersion: 1, days: [] }, undefined, 'length')],
    ['conteúdo que não é JSON', () => completion('isto não é json')],
    ['JSON fora do esquema', () => completion({ schemaVersion: 1, days: [{ dayIndex: 1 }] })],
    ['chave a mais', () => completion({ schemaVersion: 1, days: [], nota: 'texto livre' })],
    ['corpo que não é JSON', () => 'texto solto'],
  ])('200 com %s: AI_INVALID_OUTPUT com SCHEMA e custo do uso', async (_n, make) => {
    srv.setResponder((_r, res) => {
      const b = make();
      if (typeof b === 'string') { res.writeHead(200); res.end(b); } else json(res, 200, b);
    });
    const r = await gateway().generateWeek(request, ctx());
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_INVALID_OUTPUT', reasons: ['SCHEMA'] } });
    expect(r.usage?.costMicro === null || r.usage?.costMicro === 90000n).toBe(true); // a chamada chegou: não é custo zero
  });
  it('200 com campo error mapeia pelo error.code e custa 0', async () => {
    srv.setResponder((_r, res) => json(res, 200, { error: { code: 402, message: 'sem crédito' } }));
    const r = await gateway().generateWeek(request, ctx());
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_PROVIDER_CREDIT' }, usage: { costMicro: 0n } });
  });
});

describe('mapa de status', () => {
  it.each([
    [400, 'AI_BAD_REQUEST'], [401, 'AI_PROVIDER_AUTH'], [403, 'AI_MODERATED'], [402, 'AI_PROVIDER_CREDIT'], [408, 'AI_TIMEOUT'],
    [429, 'AI_RATE_LIMITED'], [502, 'AI_PROVIDER_ERROR'], [500, 'AI_PROVIDER_ERROR'], [504, 'AI_PROVIDER_ERROR'], [503, 'AI_NO_PROVIDER'],
  ])('HTTP %i vira %s, sem custo', async (status, code) => {
    srv.setResponder((_r, res) => json(res, status, { error: { message: `falha ${status}` } }, status === 429 ? { 'retry-after': '7' } : {}));
    const r = await gateway().generateWeek(request, ctx());
    expect(r).toMatchObject({ ok: false, failure: { code }, usage: { costMicro: 0n, attempts: 1 } });
    if (status === 429) expect(!r.ok && r.failure.retryAfterSec).toBe(7);
  });
  it('429 com Retry-After ilegível não inventa espera', async () => {
    srv.setResponder((_r, res) => json(res, 429, {}, { 'retry-after': 'amanhã' }));
    const r = await gateway().generateWeek(request, ctx());
    expect(!r.ok && r.failure.retryAfterSec).toBeUndefined();
  });
  it('tempo limite do CallCtx: AI_TIMEOUT com custo desconhecido, que o acerto cobra pela reserva', async () => {
    srv.setResponder(() => new Promise(() => undefined)); // nunca responde
    const t0 = Date.now();
    const r = await gateway().generateWeek(request, ctx({ timeoutMs: 150 }));
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_TIMEOUT' }, usage: { costMicro: null, costEstimated: true } });
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it('conexão que cai no meio da resposta: custo desconhecido', async () => {
    srv.setResponder((_r, res) => { res.writeHead(200, { 'content-length': '1000' }); res.write('{"id":'); setTimeout(() => res.destroy(), 20); });
    expect(await gateway().generateWeek(request, ctx())).toMatchObject({ ok: false, failure: { code: 'AI_PROVIDER_ERROR' }, usage: { costMicro: null, costEstimated: true } });
  });
  it('redirecionamento não é seguido: a chave nunca vai a outro endereço', async () => {
    const other = await startProvider((_r, res) => json(res, 200, completion('x')));
    srv.setResponder((_r, res) => { res.writeHead(307, { location: `${other.baseUrl}/chat/completions` }); res.end(); });
    const r = await gateway().generateWeek(request, ctx());
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_PROVIDER_ERROR' } });
    expect(other.seen).toHaveLength(0);
    await other.close();
  });
  it('fornecedor fora do ar (conexão recusada): AI_PROVIDER_ERROR', async () => {
    const dead = await startProvider((_r, res) => { res.end(); });
    const url = dead.baseUrl;
    await dead.close();
    const g = new OpenRouterGateway({ nodeEnv: 'test', baseUrl: url, modelWeek: 'm', priceInMicroPerMtok: 0, priceOutMicroPerMtok: 0 }, KEY);
    expect(await g.generateWeek(request, ctx())).toMatchObject({ ok: false, failure: { code: 'AI_PROVIDER_ERROR' }, usage: { costMicro: 0n } });
  });
});
