#!/usr/bin/env node
// Gera contract/openapi.json. O documento é escrito aqui; src/modules/*/api/dto/*.spec.ts confere que os esquemas Zod dos DTOs dizem o mesmo.
// Uso: node scripts/openapi-build.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const version = readFileSync(join(root, 'contract', 'VERSION'), 'utf8').trim();
// ---- blocos reutilizáveis -------------------------------------------------
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ 'application/json': { schema } });
const uuid = { type: 'string', format: 'uuid' };
const dateTime = { type: 'string', format: 'date-time' };
const nullable = (schema) => ({ ...schema, type: [schema.type, 'null'] });
const obj = (required, properties) => ({ type: 'object', required, properties });
const retryAfterHeader = {
  description: 'Segundos até poder tentar de novo.',
  schema: { type: 'integer' },
};
const errorResponse = (description, withRetryAfter = false) => ({
  description,
  ...(withRetryAfter ? { headers: { 'Retry-After': retryAfterHeader } } : {}),
  content: json(ref('ApiError')),
});
// Erros que toda rota autenticada pode devolver. O código exato vem na descrição.
const common = {
  500: errorResponse('INTERNAL'),
  429: errorResponse('RATE_LIMITED', true),
};
const authed = {
  401: errorResponse('AUTH_REQUIRED (token ausente, inválido ou vencido) ou AUTH_SESSION_REVOKED (sessão encerrada)'),
};
const invalid = { 400: errorResponse('VALIDATION_FAILED (corpo ou parâmetro inválido)') };
const noContent = { 204: { description: 'sem corpo' } };
const bearer = [{ bearerAuth: [] }];

const doc = {
  openapi: '3.1.0',
  info: { title: 'Evo-Training API', version },
  paths: {
    '/healthz': {
      get: {
        operationId: 'healthz',
        summary: 'A API está de pé',
        responses: {
          200: {
            description: 'ok',
            content: { 'application/json': { schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', const: true } } } } },
          },
        },
      },
    },
    '/readyz': {
      get: {
        operationId: 'readyz',
        summary: 'A API está pronta (banco responde)',
        responses: {
          200: {
            description: 'pronta',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['db', 'queue'],
                  properties: { db: { type: 'boolean', const: true }, queue: { type: 'null' } },
                },
              },
            },
          },
          503: {
            description: 'banco indisponível',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['db', 'queue'],
                  properties: { db: { type: 'boolean', const: false }, queue: { type: 'null' } },
                },
              },
            },
          },
        },
      },
    },
    '/v1/auth/login': {
      post: {
        operationId: 'login',
        summary: 'Entrar com e-mail e senha',
        security: [],
        requestBody: { required: true, content: json(ref('LoginRequest')) },
        responses: {
          200: { description: 'ok', content: json(ref('LoginResponse')) },
          ...invalid,
          401: errorResponse('AUTH_INVALID_CREDENTIALS (e-mail inexistente, senha errada ou e-mail travado; com `Retry-After` e `retryAfterSec` quando travado)', true),
          ...common,
        },
      },
    },
    '/v1/auth/logout': {
      post: {
        operationId: 'logout',
        summary: 'Encerrar a sessão atual',
        security: bearer,
        responses: { ...noContent, ...authed, ...common },
      },
    },
    '/v1/me': {
      get: {
        operationId: 'getMe',
        summary: 'Dados do usuário autenticado e termos pendentes',
        security: bearer,
        responses: { 200: { description: 'ok', content: json(ref('MeResponse')) }, ...authed, ...common },
      },
    },
    '/v1/me/password': {
      post: {
        operationId: 'changePassword',
        summary: 'Trocar a senha (revoga as outras sessões)',
        security: bearer,
        requestBody: { required: true, content: json(ref('ChangePasswordRequest')) },
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          422: errorResponse('PASSWORD_INVALID (senha atual errada) ou PASSWORD_WEAK (nova senha fora de 10 a 128 caracteres)'),
          ...common,
        },
      },
    },
    '/v1/me/sessions': {
      get: {
        operationId: 'listMySessions',
        summary: 'Aparelhos com sessão aberta',
        security: bearer,
        responses: { 200: { description: 'ok', content: json({ type: 'array', items: ref('SessionItem') }) }, ...authed, ...common },
      },
      delete: {
        operationId: 'revokeOtherSessions',
        summary: 'Encerrar todas as sessões, menos a atual',
        security: bearer,
        responses: { ...noContent, ...authed, ...common },
      },
    },
    '/v1/me/sessions/{sessionId}': {
      delete: {
        operationId: 'revokeSession',
        summary: 'Encerrar uma sessão do próprio usuário',
        security: bearer,
        parameters: [{ name: 'sessionId', in: 'path', required: true, schema: uuid }],
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          404: errorResponse('NOT_FOUND (sessão inexistente ou de outro usuário)'),
          ...common,
        },
      },
    },
    '/v1/me/terms': {
      get: {
        operationId: 'getMyTerms',
        summary: 'Versão vigente dos termos e o aceite do usuário',
        security: bearer,
        responses: { 200: { description: 'ok', content: json(ref('TermsResponse')) }, ...authed, ...common },
      },
    },
    '/v1/me/terms-acceptances': {
      post: {
        operationId: 'acceptTerms',
        summary: 'Aceitar a versão vigente de um documento',
        security: bearer,
        requestBody: { required: true, content: json(ref('TermsAcceptanceRequest')) },
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          422: errorResponse('VALIDATION_FAILED (a versão não é a vigente)'),
          ...common,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'Token opaco "<tenantId>.<segredo>" devolvido pelo login.' },
    },
    schemas: {
      ApiError: obj(['error'], {
        error: obj(['code', 'message', 'details', 'requestId', 'retryAfterSec'], {
          code: { type: 'string' },
          message: { type: 'string' },
          details: { type: 'array', items: {} },
          requestId: { type: 'string' },
          retryAfterSec: nullable({ type: 'integer' }),
        }),
      }),
      Roles: obj(['admin', 'coach', 'athlete'], {
        admin: { type: 'boolean' },
        coach: { type: 'boolean' },
        athlete: { type: 'boolean' },
      }),
      TeamBrand: obj(['name', 'accentHex'], { name: { type: 'string' }, accentHex: nullable({ type: 'string' }) }),
      UserSummary: obj(['id', 'name', 'email', 'roles'], {
        id: uuid,
        name: { type: 'string' },
        email: { type: 'string' },
        roles: ref('Roles'),
      }),
      LoginRequest: obj(['email', 'password', 'client'], {
        email: { type: 'string', minLength: 1, maxLength: 254 },
        password: { type: 'string', minLength: 1, maxLength: 128 },
        client: { type: 'string', enum: ['web', 'mobile'] },
        deviceLabel: { type: 'string', maxLength: 80 },
        deviceId: uuid,
      }),
      LoginResponse: obj(['token', 'user', 'team'], {
        token: { type: 'string' },
        user: ref('UserSummary'),
        team: ref('TeamBrand'),
      }),
      MeResponse: obj(['user', 'roles', 'team', 'termsPending'], {
        user: ref('UserSummary'),
        roles: ref('Roles'),
        team: ref('TeamBrand'),
        termsPending: {
          type: 'array',
          items: obj(['docKind', 'version'], { docKind: { type: 'string', enum: ['terms', 'privacy'] }, version: { type: 'integer' } }),
        },
      }),
      ChangePasswordRequest: obj(['currentPassword', 'newPassword'], {
        currentPassword: { type: 'string', minLength: 1, maxLength: 128 },
        newPassword: { type: 'string', maxLength: 128 },
      }),
      SessionItem: obj(['id', 'client', 'deviceLabel', 'lastUsedAt', 'current'], {
        id: uuid,
        client: { type: 'string', enum: ['web', 'mobile'] },
        deviceLabel: nullable({ type: 'string' }),
        lastUsedAt: dateTime,
        current: { type: 'boolean' },
      }),
      TermsDocument: obj(['docKind', 'version', 'bodyPt', 'publishedAt', 'accepted', 'acceptedAt'], {
        docKind: { type: 'string', enum: ['terms', 'privacy'] },
        version: { type: 'integer' },
        bodyPt: { type: 'string' },
        publishedAt: dateTime,
        accepted: { type: 'boolean' },
        acceptedAt: nullable(dateTime),
      }),
      TermsResponse: obj(['documents'], { documents: { type: 'array', items: ref('TermsDocument') } }),
      TermsAcceptanceRequest: obj(['docKind', 'version'], {
        docKind: { type: 'string', enum: ['terms', 'privacy'] },
        version: { type: 'integer', minimum: 1 },
      }),
    },
  },
};
const text = `${JSON.stringify(doc, null, 2)}\n`;
const file = join(root, 'contract', 'openapi.json');
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) { console.error('contract/openapi.json desatualizado: rode yarn openapi:build'); process.exit(1); }
} else writeFileSync(file, text);
