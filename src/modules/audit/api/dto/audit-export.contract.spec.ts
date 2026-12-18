import { describe, expect, it } from 'vitest';
import { AUTH, describeRoutes, opOf, type ExpectedRoute } from '../../../../../test/support/route-contract.js';
import { fromZod, paramsFromContract, type Json } from '../../../../testing/contract-compare.js';
import { auditExportQuerySchema } from './audit-export.dto.js';

// Rota 26 (HIST-ET-028): contrato do sprint 6. O controlador está implementado; este teste confere o contrato com o DTO.
const VF = ['VALIDATION_FAILED'];
const expected: ExpectedRoute[] = [
  { n: 26, key: 'get /v1/audit/export.csv', roles: ['admin'], success: 200, details: [], idempotency: 'none', errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 409: ['AUDIT_EXPORT_BUSY'], 422: VF, 429: ['RATE_LIMITED'] } },
];
describeRoutes(expected);

describe('contrato OpenAPI da auditoria em CSV diz o mesmo que o DTO Zod', () => {
  it('parâmetros de consulta', () => {
    expect(paramsFromContract('/v1/audit/export.csv', 'get', 'query')).toEqual(fromZod(auditExportQuerySchema, 'input'));
  });
  it('a resposta 200 é text/csv, com Content-Disposition e Cache-Control', () => {
    const ok = (opOf('get /v1/audit/export.csv').responses as Record<string, Json>)['200']!;
    expect(Object.keys(ok.content as Json)).toEqual(['text/csv']);
    expect(Object.keys(ok.headers as Json).sort()).toEqual(['Cache-Control', 'Content-Disposition']);
  });
});

describe('regras do contrato da rota 26', () => {
  it('from e to são obrigatórios e no formato AAAA-MM-DD (400); a janela é regra do caso de uso (422)', () => {
    expect(auditExportQuerySchema.safeParse({}).success).toBe(false);
    expect(auditExportQuerySchema.safeParse({ from: '2027-01-01' }).success).toBe(false);
    expect(auditExportQuerySchema.safeParse({ from: '2027-01-01', to: '01/02/2027' }).success).toBe(false);
    expect(auditExportQuerySchema.safeParse({ from: '2027-02-01', to: '2027-01-01' }).success).toBe(true);
  });
});
