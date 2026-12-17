import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, paramsFromContract, type ContractCase } from '../../../../testing/contract-compare.js';
import {
  athleteInjuryParamSchema, athleteMarkParamSchema, createInjuryRequestSchema, injuriesResponseSchema, injurySchema, marksResponseSchema,
  markSchema, preferencesRequestSchema, profileSchema, putMarkRequestSchema, putProfileRequestSchema, updateInjuryRequestSchema,
} from './athlete-profile.dto.js';

const cases: ContractCase[] = [
  ['AthleteProfile', profileSchema, 'output'],
  ['PutProfileRequest', putProfileRequestSchema, 'input'],
  ['AthleteMark', markSchema, 'output'],
  ['AthleteMarksResponse', marksResponseSchema, 'output'],
  ['PutMarkRequest', putMarkRequestSchema, 'input'],
  ['AthleteInjury', injurySchema, 'output'],
  ['AthleteInjuriesResponse', injuriesResponseSchema, 'output'],
  ['CreateInjuryRequest', createInjuryRequestSchema, 'input'],
  ['UpdateInjuryRequest', updateInjuryRequestSchema, 'input'],
  ['PreferencesRequest', preferencesRequestSchema, 'input'],
];

describe('contrato OpenAPI da ficha, marcas e lesões diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('os parâmetros de caminho com dois ids (rotas 32 e 35)', () => {
    expect(paramsFromContract('/v1/athletes/{athleteId}/marks/{exerciseId}', 'put', 'path')).toEqual(fromZod(athleteMarkParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/injuries/{injuryId}', 'patch', 'path')).toEqual(fromZod(athleteInjuryParamSchema, 'input'));
  });
  it('peso: 300,00 e 0,01 passam; 0, 999,01 e 80,555 não', () => {
    const ok = (oneRmKg: number) => putMarkRequestSchema.safeParse({ oneRmKg, measuredOn: '2027-01-05', source: 'tested' }).success;
    expect([ok(300), ok(0.01), ok(999), ok(0), ok(999.01), ok(80.555), ok(-1)]).toEqual([true, true, true, false, false, false, false]);
  });
  it('a ficha pede todas as chaves; lesão exige região', () => {
    expect(putProfileRequestSchema.safeParse({ goal: null, level: null, daysPerWeek: null, minutesPerSession: null }).success).toBe(false);
    expect(createInjuryRequestSchema.safeParse({ startedOn: '2027-01-05' }).success).toBe(false);
    expect(createInjuryRequestSchema.safeParse({ region: 'other', startedOn: '2027-01-05' }).success).toBe(true);
  });
});
