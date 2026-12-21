import { Body, Controller, Post, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createZodDto } from 'nestjs-zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../../src/app.module.js';
import { configureApp, Public } from '../../src/platform/http/index.js';
import { createTestDatabase, type TestDatabase } from '../support/db.js';

class EchoDto extends createZodDto(z.object({ name: z.string().min(1) })) {}

@Public()
@Controller('_teste')
class EchoController {
  @Post('eco')
  eco(@Body() body: EchoDto) {
    return { name: body.name };
  }
}

async function boot(databaseUrl: string, corsOrigins = ''): Promise<{ app: INestApplication; base: string }> {
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'fatal';
  process.env.DATABASE_URL = databaseUrl;
  const mod = await Test.createTestingModule({ imports: [AppModule], controllers: [EchoController] }).compile();
  const app = mod.createNestApplication<NestExpressApplication>();
  configureApp(app, { TRUST_PROXY: 'false', CORS_ORIGINS: corsOrigins });
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  return { app, base: `http://127.0.0.1:${addr.port}` };
}

let td: TestDatabase;
let up: { app: INestApplication; base: string };
let down: { app: INestApplication; base: string };

beforeAll(async () => {
  td = await createTestDatabase('e2e');
  up = await boot(td.appUrl);
  down = await boot('postgresql://app:semsenha@127.0.0.1:1/inexistente'); // banco fora do ar
});
afterAll(async () => {
  await up?.app.close();
  await down?.app.close();
  await td?.drop();
});

describe('saúde', () => {
  it('GET /healthz devolve 200 {"ok":true}, sem login', async () => {
    const r = await fetch(`${up.base}/healthz`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-powered-by')).toBeNull();
    expect(r.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('GET /readyz devolve 200 {"db":true,"queue":null} com o banco no ar', async () => {
    const r = await fetch(`${up.base}/readyz`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ db: true, queue: null });
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it('GET /readyz devolve 503 sem o banco', async () => {
    const r = await fetch(`${down.base}/readyz`);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ db: false, queue: null });
  });
  it('permite que o app leia o nome do anexo sem liberar outras origens', async () => {
    const origin = 'http://127.0.0.1:4313';
    const server = await boot(td.appUrl, origin);
    try {
      const allowed = await fetch(`${server.base}/healthz`, { headers: { Origin: origin } });
      expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
      expect(allowed.headers.get('access-control-expose-headers')).toMatch(/content-disposition/i);
      const denied = await fetch(`${server.base}/healthz`, { headers: { Origin: 'https://outro.exemplo' } });
      expect(denied.headers.get('access-control-allow-origin')).toBeNull();
    } finally {
      await server.app.close();
    }
  });
  it('cabeçalhos de segurança do helmet e CORS desligado', async () => {
    const r = await fetch(`${up.base}/healthz`, { headers: { Origin: 'https://outro.exemplo' } });
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('formato único de erro', () => {
  const shape = (e: Record<string, unknown>) => {
    expect(Object.keys(e).sort()).toEqual(['code', 'details', 'message', 'requestId', 'retryAfterSec']);
    expect(Array.isArray(e.details)).toBe(true);
    expect(e.requestId).toMatch(/^[0-9a-f-]{36}$/);
  };
  it('rota inexistente devolve NOT_FOUND', async () => {
    const r = await fetch(`${up.base}/nao-existe`);
    expect(r.status).toBe(404);
    const { error } = (await r.json()) as { error: Record<string, unknown> };
    shape(error);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe('Não encontramos o que você procura.');
    expect(error.retryAfterSec).toBeNull();
  });
  it('erro de validação devolve VALIDATION_FAILED sem eco do valor enviado', async () => {
    const r = await fetch(`${up.base}/_teste/eco`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 123 }) });
    expect(r.status).toBe(400);
    const text = await r.text();
    const { error } = JSON.parse(text) as { error: Record<string, unknown> };
    shape(error);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.message).toBe('Alguns dados estão inválidos. Confira os campos.');
    // O requestId é aleatório e pode conter os mesmos dígitos: a checagem de eco ignora esse campo.
    expect(text.replace(String(error.requestId), '')).not.toContain('123');
  });
  it('corpo válido passa', async () => {
    const r = await fetch(`${up.base}/_teste/eco`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'ok' }) });
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ name: 'ok' });
  });
  it('corpo acima de 1 MB é recusado', async () => {
    const r = await fetch(`${up.base}/_teste/eco`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x'.repeat(1_100_000) }) });
    expect(r.status).toBe(413);
    const { error } = (await r.json()) as { error: { code: string } };
    expect(error.code).toBe('VALIDATION_FAILED'); // 413 entra no formato único como VALIDATION_FAILED (AllExceptionsFilter)
  });
});
