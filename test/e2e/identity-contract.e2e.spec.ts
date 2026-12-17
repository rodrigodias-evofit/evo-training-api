import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from '../../src/platform/errors/all-exceptions.filter.js';
import { IdentityModule } from '../../src/modules/identity/index.js';

const SESSION = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const routes: Array<[string, string, unknown?]> = [
  ['POST', '/v1/auth/login', { email: 'a@exemplo.test', password: 'x', client: 'web' }],
  ['POST', '/v1/auth/logout'],
  ['GET', '/v1/me'],
  ['POST', '/v1/me/password', { currentPassword: 'a', newPassword: 'b' }],
  ['GET', '/v1/me/sessions'],
  ['DELETE', `/v1/me/sessions/${SESSION}`],
  ['DELETE', '/v1/me/sessions'],
  ['GET', '/v1/me/terms'],
  ['POST', '/v1/me/terms-acceptances', { docKind: 'terms', version: 1 }],
];

let app: INestApplication;
let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    imports: [IdentityModule],
    providers: [
      { provide: APP_PIPE, useClass: ZodValidationPipe },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  }).compile();
  app = mod.createNestApplication();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
});
afterAll(() => app?.close());

const call = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe('rotas da identidade (etapa 1: contrato)', () => {
  it.each(routes)('%s %s responde 501 no formato único de erro', async (method, path, body) => {
    const r = await call(method, path, body);
    expect(r.status).toBe(501);
    const { error } = (await r.json()) as { error: Record<string, unknown> };
    expect(Object.keys(error).sort()).toEqual(['code', 'details', 'message', 'requestId', 'retryAfterSec']);
  });

  it('as rotas testadas são exatamente as do contrato', () => {
    const doc = JSON.parse(readFileSync(new URL('../../contract/openapi.json', import.meta.url), 'utf8')) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const fromDoc = Object.entries(doc.paths)
      .filter(([p]) => p.startsWith('/v1/'))
      .flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p.replace('{sessionId}', SESSION)}`))
      .sort();
    expect(routes.map(([m, p]) => `${m} ${p}`).sort()).toEqual(fromDoc);
  });

  it('corpo inválido devolve 400 VALIDATION_FAILED, sem eco do valor', async () => {
    const r = await call('POST', '/v1/auth/login', { email: 'a@exemplo.test', password: 'segredo-enviado', client: 'tv' });
    expect(r.status).toBe(400);
    const text = await r.text();
    expect(JSON.parse(text).error.code).toBe('VALIDATION_FAILED');
    expect(text).not.toContain('segredo-enviado');
  });

  it('sessionId fora do formato uuid devolve 400', async () => {
    const r = await call('DELETE', '/v1/me/sessions/nao-e-uuid');
    expect(r.status).toBe(400);
  });
});
