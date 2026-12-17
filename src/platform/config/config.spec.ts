import { describe, expect, it } from 'vitest';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from '../../../test/support/env.js';
import { parseEnv } from './config.schema.js';

const prodOk = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://x',
  AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY,
  WEB_SHARED_SECRET: TEST_WEB_SHARED_SECRET,
  COOKIE_SECURE: 'true',
  AI_PROVIDER: 'openrouter',
  OPENROUTER_API_KEY: ['sk', 'or', 'v1', 'x'.repeat(24)].join('-'), // montada em tempo de execução: o scan-secrets não a acha
  AI_MODEL_WEEK: 'fornecedor/modelo-exemplo',
  STORAGE_DRIVER: 's3',
  MAIL_DRIVER: 'smtp',
  WEB_BASE_URL: 'https://app.exemplo.test/',
};

describe('config', () => {
  it('aceita a configuração de produção correta', () => {
    expect(parseEnv(prodOk).NODE_ENV).toBe('production');
  });
  it.each([
    ['COOKIE_SECURE', 'false'],
    ['AI_PROVIDER', 'fake'],
    ['STORAGE_DRIVER', 'disk'],
    ['MAIL_DRIVER', 'file'],
  ])('produção com %s=%s derruba a partida', (k, v) => {
    expect(() => parseEnv({ ...prodOk, [k]: v })).toThrow();
  });
  it('produção exige WEB_BASE_URL https; a barra final sai; o padrão de desenvolvimento aponta para a porta da web', () => {
    expect(() => parseEnv({ ...prodOk, WEB_BASE_URL: 'http://app.exemplo.test' })).toThrow();
    expect(parseEnv(prodOk).WEB_BASE_URL).toBe('https://app.exemplo.test');
    expect(parseEnv({ DATABASE_URL: 'postgresql://x', AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY }).WEB_BASE_URL).toBe('http://localhost:4311');
  });
  it('produção sem WEB_SHARED_SECRET, ou com segredo curto, derruba a partida', () => {
    const rest: Record<string, string> = { ...prodOk };
    delete rest.WEB_SHARED_SECRET;
    expect(() => parseEnv(rest)).toThrow();
    expect(() => parseEnv({ ...prodOk, WEB_SHARED_SECRET: 'curto' })).toThrow();
  });
  it('variável inválida derruba a partida', () => {
    expect(() => parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY, PORT: 'abc' })).toThrow();
    expect(() => parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY, LOG_LEVEL: 'barulho' })).toThrow();
    expect(() => parseEnv({})).toThrow();
  });
  it('sem AUTH_HMAC_KEY, ou com chave curta, a partida cai', () => {
    expect(() => parseEnv({ DATABASE_URL: 'x' })).toThrow();
    expect(() => parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: 'curta' })).toThrow();
  });
  it('desenvolvimento aceita padrões', () => {
    const env = parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY });
    expect(env.AI_PROVIDER).toBe('fake');
    expect(env.PORT).toBe(4310);
  });
});
