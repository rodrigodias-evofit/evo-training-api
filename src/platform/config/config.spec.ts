import { describe, expect, it } from 'vitest';
import { parseEnv } from './config.schema.js';

const prodOk = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://x',
  COOKIE_SECURE: 'true',
  AI_PROVIDER: 'openrouter',
  STORAGE_DRIVER: 's3',
  MAIL_DRIVER: 'smtp',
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
  it('variável inválida derruba a partida', () => {
    expect(() => parseEnv({ DATABASE_URL: 'x', PORT: 'abc' })).toThrow();
    expect(() => parseEnv({ DATABASE_URL: 'x', LOG_LEVEL: 'barulho' })).toThrow();
    expect(() => parseEnv({})).toThrow();
  });
  it('desenvolvimento aceita padrões', () => {
    const env = parseEnv({ DATABASE_URL: 'x' });
    expect(env.AI_PROVIDER).toBe('fake');
    expect(env.PORT).toBe(4310);
  });
});
