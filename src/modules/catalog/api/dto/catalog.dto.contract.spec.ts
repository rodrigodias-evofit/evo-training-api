import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, paramsFromContract, type ContractCase } from '../../../../testing/contract-compare.js';
import {
  catalogMetaSchema, createExerciseRequestSchema, exerciseDetailSchema, exerciseIdParamSchema, exerciseSchema, exercisesPageSchema,
  exercisesQuerySchema, exerciseSubstituteSchema, setSubstitutesRequestSchema, substitutesResponseSchema, updateExerciseRequestSchema,
} from './catalog.dto.js';

const cases: ContractCase[] = [
  ['CatalogMeta', catalogMetaSchema, 'output'],
  ['Exercise', exerciseSchema, 'output'],
  ['ExerciseSubstitute', exerciseSubstituteSchema, 'output'],
  ['ExerciseDetail', exerciseDetailSchema, 'output'],
  ['ExercisesPage', exercisesPageSchema, 'output'],
  ['CreateExerciseRequest', createExerciseRequestSchema, 'input'],
  ['UpdateExerciseRequest', updateExerciseRequestSchema, 'input'],
  ['SetSubstitutesRequest', setSubstitutesRequestSchema, 'input'],
  ['SubstitutesResponse', substitutesResponseSchema, 'output'],
];

describe('contrato OpenAPI do catálogo diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('os parâmetros de consulta (rota 41) e de caminho (rotas 42 a 46)', () => {
    expect(paramsFromContract('/v1/catalog/exercises', 'get', 'query')).toEqual(fromZod(exercisesQuerySchema, 'input'));
    for (const [path, method] of [['/v1/catalog/exercises/{id}', 'get'], ['/v1/catalog/exercises/{id}', 'patch'], ['/v1/catalog/exercises/{id}', 'delete'], ['/v1/catalog/exercises/{id}/substitutes', 'put']] as const) {
      expect(paramsFromContract(path, method, 'path')).toEqual(fromZod(exerciseIdParamSchema, 'input'));
    }
  });
  it('a edição não reaplica os padrões da criação (PATCH sem highImpact não pode virar false)', () => {
    expect(updateExerciseRequestSchema.parse({})).toEqual({});
    expect(createExerciseRequestSchema.parse({ namePt: 'x', patternCode: 'squat', kind: 'strength', stressRegions: ['knee'], equipment: [] })).toMatchObject({ highImpact: false, isTechnique: false });
  });
  it('região de exercício não aceita other; stressRegions vazia ou repetida é recusada', () => {
    const base = { namePt: 'x', patternCode: 'squat', kind: 'strength', equipment: [] };
    expect(createExerciseRequestSchema.safeParse({ ...base, stressRegions: ['other'] }).success).toBe(false);
    expect(createExerciseRequestSchema.safeParse({ ...base, stressRegions: [] }).success).toBe(false);
    expect(createExerciseRequestSchema.safeParse({ ...base, stressRegions: ['knee', 'knee'] }).success).toBe(false);
    expect(updateExerciseRequestSchema.safeParse({ stressRegions: [] }).success).toBe(false);
  });
});
