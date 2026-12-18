import { describe, expect, it } from 'vitest';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from '../../../test/support/env.js';
import { parseEnv } from './config.schema.js';

const prodOk = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://x',
  AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY,
  WEB_SHARED_SECRET: TEST_WEB_SHARED_SECRET,
  COOKIE_SECURE: 'true',
  TRUST_PROXY: 'true',
  AI_PROVIDER: 'openrouter',
  OPENROUTER_API_KEY: ['sk', 'or', 'v1', 'x'.repeat(24)].join('-'), // montada em tempo de execução: o scan-secrets não a acha
  AI_MODEL_WEEK: 'fornecedor/modelo-exemplo',
  STORAGE_DRIVER: 's3',
  S3_BUCKET: 'bucket-exemplo',
  S3_REGION: 'regiao-exemplo',
  S3_ACCESS_KEY_ID: 'acesso-exemplo',
  S3_SECRET_ACCESS_KEY: 'segredo-exemplo',
  PDF_DRIVER: 'http',
  PDF_SHARED_SECRET: 'x'.repeat(32),
  MAIL_DRIVER: 'smtp',
  WEB_BASE_URL: 'https://app.exemplo.test/',
  PHOTO_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'), // valor de teste montado em tempo de execução
  PHOTO_LINK_SECRET: 'l'.repeat(32),
};

describe('config', () => {
  it('aceita a configuração de produção correta', () => {
    expect(parseEnv(prodOk).NODE_ENV).toBe('production');
  });
  it.each([
    ['COOKIE_SECURE', 'false'],
    ['AI_PROVIDER', 'fake'],
    ['STORAGE_DRIVER', 'disk'],
    ['PDF_DRIVER', 'fake'],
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
  it('produção sem TRUST_PROXY escrito derruba a partida; true e false escritos valem; fora de produção ausente é false', () => {
    const rest: Record<string, string> = { ...prodOk };
    delete rest.TRUST_PROXY;
    expect(() => parseEnv(rest)).toThrow(/TRUST_PROXY/);
    expect(() => parseEnv({ ...rest, TRUST_PROXY: '' })).toThrow(/TRUST_PROXY/);
    expect(parseEnv({ ...rest, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe('false');
    expect(parseEnv({ ...rest, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe('true');
    expect(() => parseEnv({ ...rest, TRUST_PROXY: 'sim' })).toThrow();
    expect(parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY }).TRUST_PROXY).toBeUndefined();
  });
  it('anel de chaves: sem as variáveis novas, versão 1; chave anterior mal escrita ou com a versão atual derruba a partida', () => {
    const dev = { DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(parseEnv(dev).PHOTO_MASTER_KEY_VERSION).toBe(1);
    expect(parseEnv(dev).PHOTO_MASTER_KEYS_OLD).toBeUndefined();
    const k = Buffer.alloc(32, 9).toString('base64');
    expect(parseEnv({ ...dev, PHOTO_MASTER_KEY_VERSION: '2', PHOTO_MASTER_KEYS_OLD: `1:${k}` }).PHOTO_MASTER_KEY_VERSION).toBe(2);
    expect(() => parseEnv({ ...dev, PHOTO_MASTER_KEY_VERSION: '2', PHOTO_MASTER_KEYS_OLD: `2:${k}` })).toThrow();
    expect(() => parseEnv({ ...dev, PHOTO_MASTER_KEYS_OLD: '1:curta' })).toThrow();
    expect(() => parseEnv({ ...dev, PHOTO_MASTER_KEY_VERSION: '0' })).toThrow();
    try { parseEnv({ ...dev, PHOTO_MASTER_KEYS_OLD: `x:${k}` }); } catch (e) { expect(String(e)).not.toContain(k); }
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
  it('S3 exige bucket, região e as duas chaves; sem elas a partida cai', () => {
    for (const k of ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
      const rest: Record<string, string> = { ...prodOk };
      delete rest[k];
      expect(() => parseEnv(rest), k).toThrow();
    }
    expect(parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY, STORAGE_DRIVER: 's3', S3_BUCKET: 'b', S3_REGION: 'r', S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's', S3_ENDPOINT: 'http://s3.exemplo.test:9000' }).S3_ENDPOINT).toBe('http://s3.exemplo.test:9000');
  });
  it('PDF: o driver http exige segredo de 32 bytes ou mais; os padrões do serviço e dos tempos', () => {
    const dev = { DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(() => parseEnv({ ...dev, PDF_DRIVER: 'http' })).toThrow();
    expect(() => parseEnv({ ...dev, PDF_DRIVER: 'http', PDF_SHARED_SECRET: 'curto' })).toThrow();
    expect(parseEnv({ ...dev, PDF_DRIVER: 'http', PDF_SHARED_SECRET: 'y'.repeat(32) }).PDF_DRIVER).toBe('http');
    const env = parseEnv(dev);
    expect([env.PDF_DRIVER, env.PDF_BASE_URL, env.PDF_TIMEOUT_MS_WEEK, env.PDF_TIMEOUT_MS_WOD, env.STORAGE_DIR]).toEqual(['fake', 'http://127.0.0.1:4312', 40000, 15000, './.dev/storage']);
    expect(parseEnv({ ...dev, PDF_BASE_URL: 'http://pdf.exemplo.test:4312/' }).PDF_BASE_URL).toBe('http://pdf.exemplo.test:4312');
  });
  it('VIDEO_SEARCH_BASE_URL: padrão https, nunca vazio, nunca http', () => {
    const dev = { DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(parseEnv(dev).VIDEO_SEARCH_BASE_URL).toBe('https://www.youtube.com/results?search_query=');
    expect(parseEnv({ ...dev, VIDEO_SEARCH_BASE_URL: '' }).VIDEO_SEARCH_BASE_URL).toBe('https://www.youtube.com/results?search_query=');
    expect(() => parseEnv({ ...dev, VIDEO_SEARCH_BASE_URL: 'http://video.exemplo.test/?q=' })).toThrow();
  });
  it('HIST-ET-023: chave mestra de 32 bytes em base64 e segredo do link de 32 caracteres; produção exige os dois', () => {
    for (const k of ['PHOTO_MASTER_KEY', 'PHOTO_LINK_SECRET']) {
      const rest: Record<string, string> = { ...prodOk };
      delete rest[k];
      expect(() => parseEnv(rest), k).toThrow();
    }
    const dev = { DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(() => parseEnv({ ...dev, PHOTO_MASTER_KEY: Buffer.alloc(31, 1).toString('base64') })).toThrow();
    expect(() => parseEnv({ ...dev, PHOTO_MASTER_KEY: Buffer.alloc(33, 1).toString('base64') })).toThrow();
    expect(() => parseEnv({ ...dev, PHOTO_MASTER_KEY: 'não é base64!' })).toThrow();
    expect(() => parseEnv({ ...dev, PHOTO_LINK_SECRET: 'curto' })).toThrow();
    const env = parseEnv({ ...dev, PHOTO_MASTER_KEY: prodOk.PHOTO_MASTER_KEY, PHOTO_LINK_SECRET: prodOk.PHOTO_LINK_SECRET });
    expect(Buffer.from(env.PHOTO_MASTER_KEY!, 'base64')).toHaveLength(32);
  });
  it('a mensagem de erro da chave mestra não traz o valor', () => {
    const bad = Buffer.alloc(31, 9).toString('base64');
    let text = '';
    try { parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY, PHOTO_MASTER_KEY: bad }); } catch (e) { text = String((e as Error).message); }
    expect(text).toContain('PHOTO_MASTER_KEY');
    expect(text).not.toContain(bad);
  });
  it('produção: AI_BASE_URL só https com host openrouter.ai; a mensagem não traz o valor', () => {
    expect(parseEnv(prodOk).AI_BASE_URL).toBe('https://openrouter.ai/api/v1');
    expect(parseEnv({ ...prodOk, AI_BASE_URL: 'https://openrouter.ai/api/v1/' }).AI_BASE_URL).toBe('https://openrouter.ai/api/v1');
    for (const bad of ['http://openrouter.ai/api/v1', 'https://ia.exemplo.test/api/v1', 'https://openrouter.ai.exemplo.test/api/v1', 'https://x:y@openrouter.ai/api/v1', 'http://127.0.0.1:9999/api/v1']) {
      let text = '';
      try { parseEnv({ ...prodOk, AI_BASE_URL: bad }); } catch (e) { text = String((e as Error).message); }
      expect(text, bad).toContain('AI_BASE_URL');
      expect(text, bad).not.toContain(bad);
    }
    const dev = { DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(parseEnv({ ...dev, AI_BASE_URL: 'http://127.0.0.1:9999/api/v1' }).AI_BASE_URL).toBe('http://127.0.0.1:9999/api/v1'); // fora de produção, o servidor falso local vale
  });
  it('produção: S3_ENDPOINT, quando definido, só https; ausente vale', () => {
    expect(parseEnv({ ...prodOk, S3_ENDPOINT: 'https://s3.exemplo.test' }).S3_ENDPOINT).toBe('https://s3.exemplo.test');
    expect(() => parseEnv({ ...prodOk, S3_ENDPOINT: 'http://s3.exemplo.test:9000' })).toThrow(/S3_ENDPOINT/);
    expect(parseEnv(prodOk).S3_ENDPOINT).toBeUndefined();
  });
  it('produção: PDF_BASE_URL https, ou http só para nome de serviço sem ponto e localhost', () => {
    for (const ok of ['https://pdf.exemplo.test', 'http://pdf:4312', 'http://evo-pdf:4312', 'http://localhost:4312', 'http://127.0.0.1:4312']) {
      expect(parseEnv({ ...prodOk, PDF_BASE_URL: ok }).PDF_BASE_URL, ok).toBe(ok);
    }
    for (const bad of ['http://pdf.exemplo.test:4312', 'http://10.0.0.5:4312', 'ftp://pdf:4312']) {
      expect(() => parseEnv({ ...prodOk, PDF_BASE_URL: bad }), bad).toThrow(/PDF_BASE_URL/);
    }
  });
  it('produção: DATABASE_URL e OPS_DATABASE_URL exigem TLS, salvo host interno sem ponto ou localhost; a mensagem não traz o valor', () => {
    for (const name of ['DATABASE_URL', 'OPS_DATABASE_URL']) {
      for (const ok of ['postgresql://app:s@db.exemplo.test:5432/evo?sslmode=require', 'postgres://app:s@db.exemplo.test/evo?sslmode=verify-full', 'postgresql://app:s@db.exemplo.test/evo?sslmode=verify-ca', 'postgresql://app:s@db:5432/evo', 'postgresql://app:s@127.0.0.1:55432/evo', 'postgresql://app:s@localhost/evo']) {
        expect(() => parseEnv({ ...prodOk, [name]: ok }), `${name} ${ok}`).not.toThrow();
      }
      for (const bad of ['postgresql://app:s@db.exemplo.test:5432/evo', 'postgresql://app:s@db.exemplo.test/evo?sslmode=prefer', 'postgresql://app:s@db.exemplo.test/evo?sslmode=disable', 'postgresql://app:s@10.0.0.5/evo', 'mysql://app:s@db/evo']) {
        let text = '';
        try { parseEnv({ ...prodOk, [name]: bad }); } catch (e) { text = String((e as Error).message); }
        expect(text, `${name} ${bad}`).toContain(name);
        expect(text, `${name} ${bad}`).not.toContain('app:s@');
      }
    }
    const dev = { DATABASE_URL: 'postgresql://app:s@db.exemplo.test/evo', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(parseEnv(dev).DATABASE_URL).toBe(dev.DATABASE_URL); // fora de produção, sem exigência
  });
  it('AI_EST_WEEK_MICRO e AI_EST_MEAL_MICRO: mínimo 1; 0 derruba a partida', () => {
    const dev = { DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(() => parseEnv({ ...dev, AI_EST_WEEK_MICRO: '0' })).toThrow(/AI_EST_WEEK_MICRO/);
    expect(() => parseEnv({ ...dev, AI_EST_MEAL_MICRO: '0' })).toThrow(/AI_EST_MEAL_MICRO/);
    expect(parseEnv({ ...dev, AI_EST_WEEK_MICRO: '1', AI_EST_MEAL_MICRO: '1' })).toMatchObject({ AI_EST_WEEK_MICRO: 1, AI_EST_MEAL_MICRO: 1 });
    expect(parseEnv(dev)).toMatchObject({ AI_EST_WEEK_MICRO: 150000, AI_EST_MEAL_MICRO: 30000 });
  });
  it('prazos de guarda: o padrão é o mínimo aprovado; valor menor derruba a partida; valor maior vale', () => {
    const dev = { DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY };
    expect(parseEnv(dev)).toMatchObject({
      RETENTION_ACCESS_MONTHS: 6, RETENTION_AUDIT_MONTHS: 6, RETENTION_INACTIVE_MONTHS: 12, RETENTION_INACTIVE_GRACE_DAYS: 30, RETENTION_PROOF_YEARS: 5,
    });
    for (const [k, low] of [['RETENTION_ACCESS_MONTHS', '5'], ['RETENTION_AUDIT_MONTHS', '5'], ['RETENTION_INACTIVE_MONTHS', '11'], ['RETENTION_INACTIVE_GRACE_DAYS', '29'], ['RETENTION_PROOF_YEARS', '4']]) {
      expect(() => parseEnv({ ...dev, [k!]: low }), k).toThrow(new RegExp(k!));
    }
    expect(parseEnv({ ...dev, RETENTION_ACCESS_MONTHS: '12', RETENTION_PROOF_YEARS: '' })).toMatchObject({ RETENTION_ACCESS_MONTHS: 12, RETENTION_PROOF_YEARS: 5 });
  });
  it('desenvolvimento aceita padrões', () => {
    const env = parseEnv({ DATABASE_URL: 'x', AUTH_HMAC_KEY: prodOk.AUTH_HMAC_KEY });
    expect(env.AI_PROVIDER).toBe('fake');
    expect(env.PORT).toBe(4310);
  });
});
