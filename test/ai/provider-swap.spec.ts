// Critério 14: AI_PROVIDER escolhe a implementação de AI_GATEWAY sem mudar o consumidor.
import { Test } from '@nestjs/testing';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { WeekGenerationService } from '../../src/modules/ai/app/generate-week.service.js';
import { AI_GATEWAY } from '../../src/modules/ai/infra/ai-gateway.js';
import { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { OpenRouterGateway } from '../../src/modules/ai/infra/openrouter.gateway.js';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from '../support/env.js';
import { sentinelKey } from './helpers.js';

const BASE = {
  NODE_ENV: 'test', DATABASE_URL: 'postgresql://app:x@127.0.0.1:1/nenhum', AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY, WEB_SHARED_SECRET: TEST_WEB_SHARED_SECRET,
  MAIL_DRIVER: 'file', WEB_BASE_URL: 'http://web.exemplo.test', LOG_LEVEL: 'fatal',
};
const saved = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});
const compile = async (env: Record<string, string>) => {
  for (const k of Object.keys(process.env)) if (k.startsWith('AI_') || k === 'OPENROUTER_API_KEY') delete process.env[k];
  Object.assign(process.env, BASE, env);
  return Test.createTestingModule({ imports: [AppModule] }).compile(); // não conecta ao banco: o pool abre sob demanda
};

describe('troca de fornecedor', () => {
  it('fake injeta o FakeAiGateway e openrouter injeta o OpenRouterGateway, no mesmo consumidor', async () => {
    const a = await compile({ AI_PROVIDER: 'fake' });
    const b = await compile({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: sentinelKey(), AI_MODEL_WEEK: 'fornecedor/modelo-exemplo' });
    try {
      expect(a.get(AI_GATEWAY)).toBeInstanceOf(FakeAiGateway);
      expect(b.get(AI_GATEWAY)).toBeInstanceOf(OpenRouterGateway);
      expect(a.get(WeekGenerationService)).toBeInstanceOf(WeekGenerationService);
      expect(b.get(WeekGenerationService)).toBeInstanceOf(WeekGenerationService);
      expect((b.get(WeekGenerationService) as unknown as { gateway: unknown }).gateway).toBe(b.get(AI_GATEWAY));
    } finally {
      await a.close();
      await b.close();
    }
  });
  it('openrouter sem chave derruba a partida, sem repetir o valor de nada', async () => {
    await expect(compile({ AI_PROVIDER: 'openrouter', AI_MODEL_WEEK: 'm' })).rejects.toThrow();
    await expect(compile({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: sentinelKey() })).rejects.toThrow(); // sem modelo
    try {
      await compile({ AI_PROVIDER: 'openrouter', AI_MODEL_WEEK: 'm' });
    } catch (e) {
      expect(String((e as Error).message)).toContain('OPENROUTER_API_KEY');
    }
  });
  it('produção com fake derruba a partida', async () => {
    await expect(compile({ NODE_ENV: 'production', AI_PROVIDER: 'fake' })).rejects.toThrow();
  });
  it('valor vazio vale como ausente (NOME= no arquivo de exemplo)', async () => {
    const m = await compile({ AI_PROVIDER: 'fake', OPENROUTER_API_KEY: '', AI_BASE_URL: '', AI_MODEL_WEEK: '', AI_EST_WEEK_MICRO: '' });
    expect(m.get(AI_GATEWAY)).toBeInstanceOf(FakeAiGateway);
    await m.close();
  });
  it('nenhum consumidor fora de modules/ai importa uma implementação concreta', () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) {
          if (n !== 'generated') walk(p);
        } else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(new URL('../../src', import.meta.url).pathname);
    const offenders = files.filter((f) => !f.includes('/modules/ai/') && /FakeAiGateway|OpenRouterGateway|fake-ai\.gateway|openrouter\.gateway/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
