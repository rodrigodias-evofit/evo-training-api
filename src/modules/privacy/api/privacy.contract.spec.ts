import { describe, expect, it } from 'vitest';
import { AUTH, codesIn, describeRoutes, opOf, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import { AUDIT_ACTIONS } from '../../audit/index.js';
import { CONSENT_KINDS } from '../../access/index.js';
import {
  ACCESS_HISTORY_ACTIONS, accessEventSchema, accessHistoryPageSchema, accessHistoryQuerySchema, exportDownloadQuerySchema, exportIdParamSchema,
  exportLinkResponseSchema, exportSchema, exportsResponseSchema, noticeSchema, passwordRequestSchema, requestDeletionResponseSchema,
  requestExportResponseSchema, updateMeRequestSchema,
} from './privacy.dto.js';

// Rotas 8 e 97 a 103 (HIST-ET-027): contrato do sprint 6. Os testes de comportamento ficam em test/privacy.
const VF = ['VALIDATION_FAILED'];
const IDEM_422 = ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REUSED'];
const PASSWORD_429 = ['RATE_LIMITED'];
/** Qualquer papel: toda rota com token declara os papéis (src/deny-by-default.spec.ts). */
const ANY_ROLE = ['admin', 'coach', 'athlete'];
const expected: ExpectedRoute[] = [
  // Rota 8: qualquer papel (`@Roles(...ALL_ROLES)`).
  {
    n: 8, key: 'patch /v1/me', roles: ANY_ROLE, success: 200, details: [], idempotency: 'none',
    errors: { 400: VF, 401: AUTH, 409: ['EMAIL_IN_USE'], 422: ['PASSWORD_INVALID', 'AGE_UNDER_18', 'VALIDATION_FAILED'], 429: PASSWORD_429 },
  },
  {
    n: 97, key: 'post /v1/me/exports', roles: ['athlete'], success: 202, details: [], idempotency: 'required',
    errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 409: ['CONFLICT', 'IDEMPOTENCY_IN_PROGRESS'], 422: IDEM_422, 429: ['RATE_LIMITED'] },
  },
  { n: 98, key: 'get /v1/me/exports', roles: ['athlete'], success: 200, details: [], idempotency: 'none', errors: { 401: AUTH, 403: ['FORBIDDEN'] } },
  {
    n: 99, key: 'post /v1/me/exports/{exportId}/link', roles: ['athlete'], success: 200, details: [], idempotency: 'none',
    errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'], 409: ['CONFLICT'], 422: ['PASSWORD_INVALID'], 429: PASSWORD_429 },
  },
  {
    n: 101, key: 'post /v1/me/deletion', roles: ['athlete'], success: 202, details: [], idempotency: 'required',
    errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 409: ['CONFLICT', 'IDEMPOTENCY_IN_PROGRESS'], 422: ['PASSWORD_INVALID', ...IDEM_422], 429: PASSWORD_429 },
  },
  { n: 102, key: 'get /v1/me/access-history', roles: ['athlete'], success: 200, details: [], idempotency: 'none', errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'] } },
];
describeRoutes(expected);

const cases: ContractCase[] = [
  ['UpdateMeRequest', updateMeRequestSchema, 'input'],
  ['RequestExportResponse', requestExportResponseSchema, 'output'],
  ['ExportDto', exportSchema, 'output'],
  ['ExportsResponse', exportsResponseSchema, 'output'],
  ['PasswordRequest', passwordRequestSchema, 'input'],
  ['ExportLinkResponse', exportLinkResponseSchema, 'output'],
  ['RequestDeletionResponse', requestDeletionResponseSchema, 'output'],
  ['AccessEventDto', accessEventSchema, 'output'],
  ['AccessHistoryPage', accessHistoryPageSchema, 'output'],
  ['NoticeDto', noticeSchema, 'output'],
];

describe('contrato OpenAPI dos direitos do titular diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros de caminho e de consulta', () => {
    expect(paramsFromContract('/v1/me/exports/{exportId}/link', 'post', 'path')).toEqual(fromZod(exportIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/me/exports/{exportId}/download', 'get', 'path')).toEqual(fromZod(exportIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/me/exports/{exportId}/download', 'get', 'query')).toEqual(fromZod(exportDownloadQuerySchema, 'input'));
    expect(paramsFromContract('/v1/me/access-history', 'get', 'query')).toEqual(fromZod(accessHistoryQuerySchema, 'input'));
  });
});

describe('rotas públicas da HIST-ET-027 (100 e 103)', () => {
  it('rota 100: sem token, sem papel, sem marca de saúde; 404 e 410 LINK_EXPIRED; o arquivo é application/zip', () => {
    const op = opOf('get /v1/me/exports/{exportId}/download');
    expect(op.security).toBeUndefined();
    expect(op['x-roles']).toBeUndefined();
    expect(op['x-health']).toBeUndefined();
    const r = op.responses as Record<string, Json>;
    expect(Object.keys(r).sort()).toEqual(['200', '404', '410', '429', '500']);
    expect(codesIn(String(r['404']!.description))).toEqual(['NOT_FOUND']);
    expect(codesIn(String(r['410']!.description))).toEqual(['LINK_EXPIRED']);
    expect(Object.keys(r['200']!.content as Json)).toEqual(['application/zip']);
  });
  it('rota 103: sem token e sem papel; o aviso traz os seis tipos de autorização', () => {
    const op = opOf('get /v1/privacy/notice');
    expect(op.security).toBeUndefined();
    expect(op['x-roles']).toBeUndefined();
    expect(Object.keys(op.responses as Json).sort()).toEqual(['200', '429', '500']);
    expect(noticeSchema.shape.consents.element.shape.kind.options).toEqual([...CONSENT_KINDS]);
  });
});

describe('regras do contrato dos direitos do titular', () => {
  it('rota 8: corpo sem name, email nem birthDate é recusado; campo a mais também', () => {
    expect(updateMeRequestSchema.safeParse({}).success).toBe(false);
    expect(updateMeRequestSchema.safeParse({ currentPassword: 'x' }).success).toBe(false);
    expect(updateMeRequestSchema.safeParse({ name: 'Aluno Exemplo' }).success).toBe(true);
    expect(updateMeRequestSchema.safeParse({ name: 'Aluno Exemplo', goal: 'x' }).success).toBe(false);
    expect(updateMeRequestSchema.safeParse({ email: 'nao-e-email' }).success).toBe(false);
  });
  it('rotas 99 e 101: password obrigatório no formato; senha vazia passa no formato e vira 422 na regra', () => {
    expect(passwordRequestSchema.safeParse({}).success).toBe(false);
    expect(passwordRequestSchema.safeParse({ password: '' }).success).toBe(true);
  });
  it('o histórico de acesso só mostra ações access.* da lista fechada da auditoria', () => {
    expect([...ACCESS_HISTORY_ACTIONS]).toEqual(AUDIT_ACTIONS.filter((a) => a.startsWith('access.')));
  });
});
