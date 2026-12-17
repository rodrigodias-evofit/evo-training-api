import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, paramsFromContract, type ContractCase } from '../../../testing/contract-compare.js';
import { aiRequestParamSchema, aiRequestStatusSchema, aiUsageByKindSchema, aiUsageQuerySchema, aiUsageResponseSchema } from './dto.js';

const cases: ContractCase[] = [
  ['AiUsageByKind', aiUsageByKindSchema, 'output'],
  ['AiUsageResponse', aiUsageResponseSchema, 'output'],
  ['AiRequestStatus', aiRequestStatusSchema, 'output'],
];

describe('contrato OpenAPI das rotas 24 e 61 diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros: month (rota 24) e requestId (rota 61)', () => {
    expect(paramsFromContract('/v1/team/ai-usage', 'get', 'query')).toEqual(fromZod(aiUsageQuerySchema, 'input'));
    expect(paramsFromContract('/v1/ai-requests/{requestId}', 'get', 'path')).toEqual(fromZod(aiRequestParamSchema, 'input'));
  });
});
