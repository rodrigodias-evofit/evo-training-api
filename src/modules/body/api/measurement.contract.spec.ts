import { describe, expect, it } from 'vitest';
import { AUTH, describeRoutes, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  listMeasurementsQuerySchema, measurementOpDataSchema, measurementSchema, measurementsAthleteParamSchema, measurementsPageSchema,
} from './measurement.dto.js';

// Rota 92 (HIST-ET-025): contrato do sprint 6, implementado na etapa 2 (MeasurementService e MeasurementHandler).
const VF = ['VALIDATION_FAILED'];
const expected: ExpectedRoute[] = [
  {
    n: 92, key: 'get /v1/athletes/{athleteId}/measurements', roles: ['athlete', 'coach'], success: 200, details: [403], idempotency: 'none', health: ['health', 'health_diary'],
    errors: { 400: VF, 401: AUTH, 403: ['CONSENT_REQUIRED', 'FORBIDDEN'], 404: ['NOT_FOUND'], 422: VF },
  },
];
describeRoutes(expected);

const schemas = openapi.components.schemas as Record<string, Json>;
const cases: ContractCase[] = [
  ['MeasurementDto', measurementSchema, 'output'],
  ['MeasurementsPage', measurementsPageSchema, 'output'],
  ['SyncMeasurementData', measurementOpDataSchema, 'input'],
];

describe('contrato OpenAPI das medidas diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros de caminho e de consulta', () => {
    expect(paramsFromContract('/v1/athletes/{athleteId}/measurements', 'get', 'path')).toEqual(fromZod(measurementsAthleteParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/measurements', 'get', 'query')).toEqual(fromZod(listMeasurementsQuerySchema, 'input'));
  });
  it('a entidade measurement da sincronização aponta para SyncMeasurementData', () => {
    expect((schemas.SyncBatchRequest!['x-entity-data'] as Json).measurement).toEqual({ $ref: '#/components/schemas/SyncMeasurementData' });
  });
});

describe('regras do contrato da medida (critério 1 da HIST-ET-025)', () => {
  const op = { measuredOn: '2027-01-08', weightKg: 78.9, waistCm: 82, hipCm: null, chestCm: null, armCm: null, thighCm: null };
  it('faixas: peso de 20 a 400 e circunferência de 10 a 300, nas bordas inclusive', () => {
    for (const w of [20, 400]) expect(measurementOpDataSchema.safeParse({ ...op, weightKg: w }).success, `peso ${w}`).toBe(true);
    for (const w of [19.9, 400.1]) expect(measurementOpDataSchema.safeParse({ ...op, weightKg: w }).success, `peso ${w}`).toBe(false);
    for (const c of [10, 300]) expect(measurementOpDataSchema.safeParse({ ...op, waistCm: c }).success, `cintura ${c}`).toBe(true);
    for (const c of [9.9, 300.1]) expect(measurementOpDataSchema.safeParse({ ...op, thighCm: c }).success, `coxa ${c}`).toBe(false);
  });
  it('data inexistente e mal escrita são recusadas; campo a mais (athleteId) também', () => {
    expect(measurementOpDataSchema.safeParse({ ...op, measuredOn: '2027-02-30' }).success).toBe(false);
    expect(measurementOpDataSchema.safeParse({ ...op, measuredOn: '2026-13-01' }).success).toBe(false);
    expect(measurementOpDataSchema.safeParse({ ...op, athleteId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' }).success).toBe(false);
  });
  it('circunferência ausente é recusada: o aparelho manda null quando não mediu', () => {
    const { waistCm, ...rest } = op;
    void waistCm;
    expect(measurementOpDataSchema.safeParse(rest).success).toBe(false);
  });
});
