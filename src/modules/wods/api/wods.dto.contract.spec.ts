import { describe, expect, it } from 'vitest';
import { FORMAT_CODES } from '../../../method/index.js';
import { fromContract, fromZod, paramsFromContract, type ContractCase } from '../../../testing/contract-compare.js';
import {
  cohortIdParamSchema, cohortSchema, cohortsPageSchema, cohortsQuerySchema, createCohortRequestSchema, setCohortMembersRequestSchema,
  updateCohortRequestSchema,
} from './cohort.dto.js';
import {
  conversionSuggestionSchema, publishWodRequestSchema, wodBoardSchema, wodDetailSchema, wodFormatSchema, wodIdParamSchema, wodListItemSchema,
  wodRequestSchema, wodSchema, wodsPageSchema, wodsQuerySchema,
} from './wod.dto.js';

// O contrato lista `null` também dentro do `enum` de campo que aceita nulo (L-101); o Zod expressa o nulo à parte.
// Aqui os dois lados perdem o `null` do `enum` antes de comparar, e o tipo (`['null', 'string']`) continua conferido.
const withoutNullInEnum = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(withoutNullInEnum);
  if (node === null || typeof node !== 'object') return node;
  return Object.fromEntries(
    Object.entries(node).map(([k, v]) => [k, k === 'enum' && Array.isArray(v) ? v.filter((x) => x !== null) : withoutNullInEnum(v)]),
  );
};

const cases: ContractCase[] = [
  ['Cohort', cohortSchema, 'output'],
  ['CohortsPage', cohortsPageSchema, 'output'],
  ['CreateCohortRequest', createCohortRequestSchema, 'input'],
  ['UpdateCohortRequest', updateCohortRequestSchema, 'input'],
  ['SetCohortMembersRequest', setCohortMembersRequestSchema, 'input'],
  ['WodRequest', wodRequestSchema, 'input'],
  ['PublishWodRequest', publishWodRequestSchema, 'input'],
  ['Wod', wodSchema, 'output'],
  ['WodListItem', wodListItemSchema, 'output'],
  ['WodsPage', wodsPageSchema, 'output'],
  ['ConversionSuggestion', conversionSuggestionSchema, 'output'],
  ['WodDetail', wodDetailSchema, 'output'],
  ['WodBoard', wodBoardSchema, 'output'],
];

describe('contrato OpenAPI de turmas, WOD e quadro diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(withoutNullInEnum(fromContract(name))).toEqual(withoutNullInEnum(fromZod(schema, io)));
  });
  it('os parâmetros de consulta (rotas 69 e 74) e de caminho (rotas 71 a 73 e 76 a 80)', () => {
    expect(paramsFromContract('/v1/cohorts', 'get', 'query')).toEqual(fromZod(cohortsQuerySchema, 'input'));
    expect(paramsFromContract('/v1/wods', 'get', 'query')).toEqual(fromZod(wodsQuerySchema, 'input'));
    for (const [path, method] of [['/v1/cohorts/{cohortId}', 'patch'], ['/v1/cohorts/{cohortId}', 'delete'], ['/v1/cohorts/{cohortId}/members', 'put']] as const) {
      expect(paramsFromContract(path, method, 'path')).toEqual(fromZod(cohortIdParamSchema, 'input'));
    }
    for (const [path, method] of [
      ['/v1/wods/{wodId}', 'get'], ['/v1/wods/{wodId}', 'put'], ['/v1/wods/{wodId}/publish', 'post'], ['/v1/wods/{wodId}/duplicate', 'post'], ['/v1/wods/{wodId}/board', 'get'],
    ] as const) {
      expect(paramsFromContract(path, method, 'path')).toEqual(fromZod(wodIdParamSchema, 'input'));
    }
  });
  it('os formatos do WOD são exatamente os do motor do método (um vocabulário só)', () => {
    expect([...wodFormatSchema.options].sort()).toEqual([...FORMAT_CODES].sort());
  });
});
