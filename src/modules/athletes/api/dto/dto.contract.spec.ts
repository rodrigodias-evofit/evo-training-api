import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, paramsFromContract, type ContractCase } from '../../../../testing/contract-compare.js';
import {
  athleteListItemSchema, athleteRefParamSchema, athletesPageSchema, athletesQuerySchema, athleteSummarySchema, consentStateSchema,
} from './athletes.dto.js';

const cases: ContractCase[] = [
  ['AthleteListItem', athleteListItemSchema, 'output'],
  ['AthletesPage', athletesPageSchema, 'output'],
  ['ConsentState', consentStateSchema, 'output'],
  ['AthleteSummary', athleteSummarySchema, 'output'],
];

describe('contrato OpenAPI dos alunos diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('os parâmetros de consulta (rota 27) e de caminho (rota 28)', () => {
    expect(paramsFromContract('/v1/athletes', 'get', 'query')).toEqual(fromZod(athletesQuerySchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}', 'get', 'path')).toEqual(fromZod(athleteRefParamSchema, 'input'));
  });
});
