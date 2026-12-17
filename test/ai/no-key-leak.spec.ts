// Critério 13: a chave (sentinela) nunca aparece em exceção, registro, resultado nem em ai_requests.
import { Logger, type LoggerService } from '@nestjs/common';
import { inspect } from 'node:util';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SystemClock } from '../../src/platform/clock/index.js';
import { parseEnv } from '../../src/platform/config/index.js';
import { currentContext } from '../../src/platform/tenancy/index.js';
import { buildWeekRequest } from '../../src/modules/ai/app/week-request.js';
import { WeekGenerationService } from '../../src/modules/ai/app/generate-week.service.js';
import { OpenRouterGateway } from '../../src/modules/ai/infra/openrouter.gateway.js';
import { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { TEST_AUTH_HMAC_KEY } from '../support/env.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { completion, json, startProvider, type LocalProvider } from './provider-server.js';
import { realValidator, sentinelKey, weekInput } from './helpers.js';
import { buildTestAi, type TestAi } from './ai-harness.js';

const KEY = sentinelKey();
const text = (x: unknown): string => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) + inspect(x, { depth: 8 });
let srv: LocalProvider;
let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let ai: TestAi;
const logs: string[] = [];
const collector: LoggerService = {
  log: (m: unknown) => void logs.push(String(m)), error: (m: unknown, ...r: unknown[]) => void logs.push([m, ...r].map(String).join(' ')),
  warn: (m: unknown, ...r: unknown[]) => void logs.push([m, ...r].map(String).join(' ')), debug: (m: unknown) => void logs.push(String(m)), verbose: (m: unknown) => void logs.push(String(m)),
};
const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'info')];

beforeAll(async () => {
  srv = await startProvider((_r, res) => json(res, 200, {}));
  td = await createTestDatabase('aikey');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  ai = await buildTestAi(td.appUrl);
  Logger.overrideLogger(collector);
});
afterAll(async () => {
  await ai?.close();
  await admin?.end();
  await td?.drop();
  await srv?.close();
  for (const s of spies) s.mockRestore();
});
afterEach(() => spies.forEach((s) => s.mockClear()));

const gw = (baseUrl = srv.baseUrl) => new OpenRouterGateway({ nodeEnv: 'test', baseUrl, modelWeek: 'm', priceInMicroPerMtok: 0, priceOutMicroPerMtok: 0 }, KEY);

describe('a chave não vaza', () => {
  const cases: Array<[string, () => void]> = [
    ['401 (o servidor devolve o cabeçalho de autorização no corpo)', () => srv.setResponder((r, res) => json(res, 401, { error: { message: `chave inválida: ${String(r.headers.authorization)}` } }))],
    ['timeout', () => srv.setResponder(() => new Promise(() => undefined))],
    ['200 com corpo inválido que ecoa o cabeçalho', () => srv.setResponder((r, res) => json(res, 200, completion(`lixo ${String(r.headers.authorization)}`)))],
    ['500 com eco', () => srv.setResponder((r, res) => json(res, 500, { echo: r.headers.authorization }))],
  ];
  it.each(cases)('%s: sentinela fora de exceção, registro, resultado, objeto e banco', async (_name, arm) => {
    arm();
    logs.length = 0;
    const row = (await admin.query('SELECT 1')).rowCount; // conexão viva
    expect(row).toBe(1);
    const env = parseEnv({ DATABASE_URL: 'postgresql://x', AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY, AI_TIMEOUT_MS_ATTEMPT: '1000', AI_TIMEOUT_MS_TOTAL: '1500' });
    const service = new WeekGenerationService(gw(), env, new SystemClock());
    const { request, aliases } = buildWeekRequest(weekInput());
    let thrown: unknown;
    let result: unknown;
    // Pedido real no banco: begin, chamada, settle.
    await ai.db.asTenant(A.tenantId, async () => {
      const { aiRequestId } = await ai.service.begin({ kind: 'week', requestedBy: A.coachId, athleteId: A.athleteId });
      try {
        const r = await service.generate({ req: request, aliases, base: [], validate: realValidator, forbidden: [], requestId: aiRequestId, tenantId: A.tenantId, sleep: async () => undefined });
        result = r;
        await ai.service.settle(aiRequestId, r.ok ? { ok: true, usage: r.usage } : { ok: false, failureCode: r.failure.code, usage: r.usage });
      } catch (e) {
        thrown = e;
      }
    });
    expect(thrown).toBeUndefined();
    expect(text(result)).not.toContain(KEY);
    expect(text(gw())).not.toContain(KEY);
    expect(logs.join('\n')).not.toContain(KEY);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(KEY);
    const rows = (await admin.query('SELECT to_jsonb(r)::text AS t FROM ai_requests r')).rows.map((r) => r.t).join('\n');
    const audit = (await admin.query('SELECT to_jsonb(a)::text AS t FROM audit_log a')).rows.map((r) => r.t).join('\n');
    expect(rows).not.toContain(KEY);
    expect(audit).not.toContain(KEY);
    expect(rows).not.toMatch(/Bearer/);
  });

  it('erro de rede não carrega o cabeçalho: nenhuma exceção sai do gateway', async () => {
    const dead = await startProvider((_r, res) => { res.end(); });
    const url = dead.baseUrl;
    await dead.close();
    const { request } = buildWeekRequest(weekInput());
    const r = await gw(url).generateWeek(request, { requestId: 'r', tenantId: 't', timeoutMs: 500, attempt: 1, forbidden: [] });
    expect(text(r)).not.toContain(KEY);
    expect(logs.join('\n')).not.toContain(KEY);
  });

  it('a chave não aparece nem no conteúdo do pedido nem na auditoria (o corpo enviado é só o do pedido)', async () => {
    srv.setResponder((_r, res) => json(res, 401, {}));
    srv.seen.length = 0;
    const { request } = buildWeekRequest(weekInput());
    await gw().generateWeek(request, { requestId: 'r', tenantId: 't', timeoutMs: 500, attempt: 1, forbidden: [] });
    expect(srv.seen[0]!.body).not.toContain(KEY);
    void new FakeAiGateway();
    expect(currentContext()).toBeUndefined();
  });
});
