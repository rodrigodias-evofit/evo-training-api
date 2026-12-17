// Sobe a API inteira (AppModule) contra um banco de teste, ouvindo em porta livre.
import type { INestApplication, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/platform/http/index.js';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from './env.js';

export interface TestAppOptions {
  appUrl: string;
  opsUrl?: string;
  controllers?: Type<unknown>[]; // controladores de teste (por exemplo, rota com @Roles)
  logLevel?: 'fatal' | 'info';
  poolMax?: number; // conexões do papel app (padrão 10)
  mailDir?: string; // pasta dos .eml (MAIL_DIR)
  overrides?: Array<[provide: unknown, value: unknown]>; // troca de provedor, por exemplo [LOG_STREAM, fluxoEmMemoria]
}

export async function createTestApp(opts: TestAppOptions): Promise<INestApplication> {
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = opts.logLevel ?? 'fatal';
  process.env.DATABASE_URL = opts.appUrl;
  if (opts.opsUrl) process.env.OPS_DATABASE_URL = opts.opsUrl;
  process.env.AUTH_HMAC_KEY = TEST_AUTH_HMAC_KEY;
  process.env.WEB_SHARED_SECRET = TEST_WEB_SHARED_SECRET;
  process.env.DB_POOL_MAX = String(opts.poolMax ?? 10);
  process.env.MAIL_DRIVER = 'file';
  if (opts.mailDir) process.env.MAIL_DIR = opts.mailDir;
  process.env.WEB_BASE_URL = 'http://web.exemplo.test';
  process.env.AI_PROVIDER = 'fake';
  let builder = Test.createTestingModule({ imports: [AppModule], controllers: opts.controllers ?? [] });
  for (const [provide, value] of opts.overrides ?? []) builder = builder.overrideProvider(provide as never).useValue(value);
  const mod = await builder.compile();
  const app = mod.createNestApplication<NestExpressApplication>();
  app.useLogger(app.get(Logger)); // como em main.ts: todo log passa pelo filtro de campos do pino
  configureApp(app, { TRUST_PROXY: 'true', CORS_ORIGINS: '' }); // X-Forwarded-For escolhe o IP de cada teste
  await app.listen(0, '127.0.0.1');
  return app;
}

export const baseUrl = (app: INestApplication): string =>
  `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;

let ipCounter = 0;
/** IP novo por chamada, em /24 diferente (o limite por IP trunca o último octeto). */
export const uniqueIp = (): string => {
  ipCounter++;
  return `10.${(ipCounter >> 8) & 255}.${ipCounter & 255}.7`;
};

export interface ApiResult<T = unknown> {
  status: number;
  headers: Headers;
  body: T;
  text: string;
}
export async function api<T = unknown>(
  app: INestApplication,
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; ip?: string; headers?: Record<string, string> } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { 'x-forwarded-for': opts.ip ?? uniqueIp() };
  Object.assign(headers, opts.headers ?? {});
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`${baseUrl(app)}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await r.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  return { status: r.status, headers: r.headers, body: body as T, text };
}
