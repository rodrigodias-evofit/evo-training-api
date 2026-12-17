import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, paramsFromContract, type ContractCase } from '../../../../testing/contract-compare.js';
import { auditItemSchema, auditPageSchema, auditQuerySchema } from './audit.dto.js';

const cases: ContractCase[] = [
  ['AuditItem', auditItemSchema, 'output'],
  ['AuditPage', auditPageSchema, 'output'],
];

describe('contrato OpenAPI da auditoria diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('os parâmetros de consulta da rota 25 (inclui a lista de ações de AUDIT_ACTIONS)', () => {
    expect(paramsFromContract('/v1/team/audit', 'get', 'query')).toEqual(fromZod(auditQuerySchema, 'input'));
  });
});
