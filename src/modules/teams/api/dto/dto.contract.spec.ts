import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, type ContractCase } from '../../../../testing/contract-compare.js';
import { teamResponseSchema, updateTeamRequestSchema } from './team.dto.js';

const cases: ContractCase[] = [
  ['TeamResponse', teamResponseSchema, 'output'],
  ['UpdateTeamRequest', updateTeamRequestSchema, 'input'],
];

describe('contrato OpenAPI da equipe diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
});
