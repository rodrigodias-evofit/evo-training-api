import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, paramsFromContract, type ContractCase } from '../../../../testing/contract-compare.js';
import { athleteIdParamSchema, athleteLinkSchema, changeCoachRequestSchema } from './athlete-coach.dto.js';

const cases: ContractCase[] = [
  ['ChangeCoachRequest', changeCoachRequestSchema, 'input'],
  ['AthleteLink', athleteLinkSchema, 'output'],
];

describe('contrato OpenAPI do vínculo aluno-treinador diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('o parâmetro de caminho da rota 23', () => {
    expect(paramsFromContract('/v1/team/athletes/{athleteId}/coach', 'put', 'path')).toEqual(fromZod(athleteIdParamSchema, 'input'));
  });
});
