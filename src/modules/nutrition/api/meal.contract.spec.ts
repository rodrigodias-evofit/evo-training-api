import { describe, expect, it } from 'vitest';
import { AUTH, describeRoutes, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  athleteRefParamSchema, confirmMealAnalysisRequestSchema, listMealsQuerySchema, mealAnalysisFoodSchema, mealAnalysisSchema, mealIdParamSchema, mealOpDataSchema,
  mealSchema, mealsPageSchema, mealSummaryQuerySchema, mealSummarySchema, requestMealAnalysisResponseSchema,
} from './meal.dto.js';

// Rotas 84 e 85 (HIST-ET-023) e 86 e 87 (HIST-ET-024): contrato do sprint 5. Os controladores estão implementados; este teste confere o contrato com os DTOs.
const VF = ['VALIDATION_FAILED'];
const CONSENT = ['CONSENT_REQUIRED', 'FORBIDDEN'];
const MEAL_READ = ['health', 'health_diary'];
const MEAL_AI = ['meal_ai', 'health_diary'];
const expected: ExpectedRoute[] = [
  {
    n: 84, key: 'get /v1/athletes/{athleteId}/meals', roles: ['athlete', 'coach'], success: 200, details: [403], idempotency: 'none', health: MEAL_READ,
    errors: { 400: VF, 401: AUTH, 403: CONSENT, 404: ['NOT_FOUND'], 422: VF },
  },
  {
    n: 85, key: 'get /v1/athletes/{athleteId}/meals/summary', roles: ['athlete', 'coach'], success: 200, details: [403], idempotency: 'none', health: MEAL_READ,
    errors: { 400: VF, 401: AUTH, 403: CONSENT, 404: ['NOT_FOUND'] },
  },
  {
    n: 86, key: 'post /v1/athletes/me/meals/{mealId}/analysis', roles: ['athlete'], success: 202, details: [403], idempotency: 'required', health: MEAL_AI,
    errors: {
      400: VF, 401: AUTH, 402: ['AI_BUDGET_EXCEEDED'], 403: ['FEATURE_DISABLED', ...CONSENT], 404: ['NOT_FOUND'], 409: ['CONFLICT', 'IDEMPOTENCY_IN_PROGRESS'],
      422: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REUSED'], 429: ['AI_USER_LIMIT', 'RATE_LIMITED'],
    },
  },
  {
    n: 87, key: 'post /v1/athletes/me/meals/{mealId}/analysis/confirm', roles: ['athlete'], success: 200, details: [403], idempotency: 'none', health: MEAL_AI,
    errors: { 400: VF, 401: AUTH, 403: CONSENT, 404: ['NOT_FOUND'], 409: ['CONFLICT'] },
  },
];
describeRoutes(expected);

const schemas = openapi.components.schemas as Record<string, Json>;
const cases: ContractCase[] = [
  ['MealAnalysisFood', mealAnalysisFoodSchema, 'output'],
  ['MealAnalysisDto', mealAnalysisSchema, 'output'],
  ['MealDto', mealSchema, 'output'],
  ['MealsPage', mealsPageSchema, 'output'],
  ['MealSummaryDto', mealSummarySchema, 'output'],
  ['RequestMealAnalysisResponse', requestMealAnalysisResponseSchema, 'output'],
  ['ConfirmMealAnalysisRequest', confirmMealAnalysisRequestSchema, 'input'],
  ['SyncMealData', mealOpDataSchema, 'input'],
];

describe('contrato OpenAPI das refeições e da análise diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros de caminho e de consulta', () => {
    expect(paramsFromContract('/v1/athletes/{athleteId}/meals', 'get', 'path')).toEqual(fromZod(athleteRefParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/meals', 'get', 'query')).toEqual(fromZod(listMealsQuerySchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/meals/summary', 'get', 'path')).toEqual(fromZod(athleteRefParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/meals/summary', 'get', 'query')).toEqual(fromZod(mealSummaryQuerySchema, 'input'));
    expect(paramsFromContract('/v1/athletes/me/meals/{mealId}/analysis', 'post', 'path')).toEqual(fromZod(mealIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/me/meals/{mealId}/analysis/confirm', 'post', 'path')).toEqual(fromZod(mealIdParamSchema, 'input'));
  });
  it('a entidade meal da sincronização aponta para SyncMealData', () => {
    expect((schemas.SyncBatchRequest!['x-entity-data'] as Json).meal).toEqual({ $ref: '#/components/schemas/SyncMealData' });
  });
});

describe('regras do contrato da refeição', () => {
  const op = { eatenAt: '2027-01-04T12:00:00Z', kind: 'lunch', description: 'Almoço de exemplo', kcal: null, proteinG: null, carbsG: null, fatG: null, photoId: null };
  it('operação meal: descrição de 1 a 500, kcal inteiro de 0 a 10000, campo a mais recusado', () => {
    expect(mealOpDataSchema.safeParse(op).success).toBe(true);
    expect(mealOpDataSchema.safeParse({ ...op, description: 'x'.repeat(501) }).success).toBe(false);
    expect(mealOpDataSchema.safeParse({ ...op, description: '' }).success).toBe(false);
    expect(mealOpDataSchema.safeParse({ ...op, kcal: -1 }).success).toBe(false);
    expect(mealOpDataSchema.safeParse({ ...op, athleteId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' }).success).toBe(false);
  });
  it('confirmar exige os quatro valores e aceita descrição opcional', () => {
    expect(confirmMealAnalysisRequestSchema.safeParse({ kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 }).success).toBe(true);
    expect(confirmMealAnalysisRequestSchema.safeParse({ kcal: 465, proteinG: 38, carbsG: 52 }).success).toBe(false);
    expect(confirmMealAnalysisRequestSchema.safeParse({ kcal: 465, proteinG: 38, carbsG: 52, fatG: 9, source: 'ai' }).success).toBe(false);
  });
  it('a estimativa nunca alcança uma resposta do treinador sem passar pelo campo analysis de MealDto', () => {
    const refs = JSON.stringify(openapi.paths).match(/MealAnalysisDto/g) ?? [];
    expect(refs).toEqual([]);
  });
});
