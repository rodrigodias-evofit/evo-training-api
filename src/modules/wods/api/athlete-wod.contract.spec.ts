import { describe, expect, it } from 'vitest';
import { AUTH, describeRoutes, opOf, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  athleteWodResultSchema, athleteWodSchema, athleteWodsQuerySchema, athleteWodsResponseSchema, requestWodPdfResponseSchema, wodPdfMetaQuerySchema,
  wodPdfMetaSchema, wodPdfParamSchema, wodResultKindSchema, wodResultOpDataSchema,
} from './athlete-wod.dto.js';
import { wodBoardSchema } from './wod.dto.js';

// Rotas 81 a 83 (HIST-ET-022): contrato do sprint 5. Os controladores respondem 501 até a etapa 2 (pendingS5 em test/authz/matrix.ts).
const VF = ['VALIDATION_FAILED'];
const expected: ExpectedRoute[] = [
  {
    n: 81, key: 'get /v1/wods/{wodId}/pdf', roles: ['athlete', 'coach'], success: 200, details: [409], idempotency: 'none',
    errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'], 409: ['PDF_NOT_READY', 'PDF_QA_FAILED'] },
  },
  {
    n: 82, key: 'post /v1/wods/{wodId}/pdf', roles: ['coach'], success: 202, details: [], idempotency: 'required',
    errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'], 409: ['CONFLICT', 'IDEMPOTENCY_IN_PROGRESS'], 422: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REUSED'] },
  },
  { n: 83, key: 'get /v1/athletes/me/wods', roles: ['athlete'], success: 200, details: [], idempotency: 'none', errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'] } },
];
describeRoutes(expected);

const schemas = openapi.components.schemas as Record<string, Json>;
const cases: ContractCase[] = [
  ['RequestWodPdfResponse', requestWodPdfResponseSchema, 'output'],
  ['WodPdfMeta', wodPdfMetaSchema, 'output'],
  ['AthleteWodResult', athleteWodResultSchema, 'output'],
  ['AthleteWodDto', athleteWodSchema, 'output'],
  ['AthleteWodsResponse', athleteWodsResponseSchema, 'output'],
  ['SyncWodResultData', wodResultOpDataSchema, 'input'],
];

describe('contrato OpenAPI do PDF do WOD, do WOD do aluno e do resultado diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros de caminho e de consulta', () => {
    for (const method of ['get', 'post']) expect(paramsFromContract('/v1/wods/{wodId}/pdf', method, 'path')).toEqual(fromZod(wodPdfParamSchema, 'input'));
    expect(paramsFromContract('/v1/wods/{wodId}/pdf', 'get', 'query')).toEqual(fromZod(wodPdfMetaQuerySchema, 'input'));
    expect(paramsFromContract('/v1/athletes/me/wods', 'get', 'query')).toEqual(fromZod(athleteWodsQuerySchema, 'input'));
  });
  it('sinceDays: padrão 14, de 1 a 60', () => {
    expect(athleteWodsQuerySchema.parse({}).sinceDays).toBe(14);
    expect(athleteWodsQuerySchema.safeParse({ sinceDays: '60' }).success).toBe(true);
    expect(athleteWodsQuerySchema.safeParse({ sinceDays: '61' }).success).toBe(false);
    expect(athleteWodsQuerySchema.safeParse({ sinceDays: '0' }).success).toBe(false);
  });
});

describe('o aluno não recebe autoria nem id de turma, e vê qa_failed como failed', () => {
  const props = (n: string) => Object.keys((schemas[n]!.properties as Json) ?? {});
  it('AthleteWodDto é o Wod sem authorId e sem cohortId, mais allowedResultKinds, myResult e pdf', () => {
    const wod = props('Wod').filter((k) => !['authorId', 'cohortId'].includes(k));
    expect(props('AthleteWodDto')).toEqual([...wod, 'allowedResultKinds', 'myResult', 'pdf']);
  });
  it('pdf.status do aluno não tem qa_failed', () => {
    const pdf = (schemas.AthleteWodDto!.properties as Json).pdf as Json;
    expect(((pdf.properties as Json).status as Json).enum).toEqual(['none', 'pending', 'rendering', 'ready', 'failed']);
  });
  it('os tipos de resultado são os mesmos do quadro (rota 80)', () => {
    const boardKinds = wodBoardSchema.shape.groups.element.shape.resultKind.options;
    expect([...wodResultKindSchema.options]).toEqual([...boardKinds]);
  });
  it('a seção wods do pacote sem internet e a entidade wod_result da sincronização apontam para estes esquemas', () => {
    expect(((schemas.OfflinePack!['x-sections'] as Json).wods as Json).items).toEqual({ $ref: '#/components/schemas/AthleteWodDto' });
    expect((schemas.SyncBatchRequest!['x-entity-data'] as Json).wod_result).toEqual({ $ref: '#/components/schemas/SyncWodResultData' });
  });
  it('o PDF do WOD responde 409 com os problemas em details, como o da semana', () => {
    expect(((opOf('get /v1/wods/{wodId}/pdf').responses as Json)['409'] as Json)['x-details-item']).toEqual(
      ((opOf('get /v1/week-versions/{versionId}/pdf').responses as Json)['409'] as Json)['x-details-item'],
    );
  });
});

describe('a combinação de campos do resultado segue resultKind', () => {
  const base = { wodId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', scale: 'rx', performedAt: '2027-01-04T10:00:00Z' } as const;
  const none = { timeMs: null, rounds: null, extraReps: null, loadKg: null };
  it('aceita cada tipo com os seus campos', () => {
    expect(wodResultOpDataSchema.safeParse({ ...base, ...none, resultKind: 'time', timeMs: 600000 }).success).toBe(true);
    expect(wodResultOpDataSchema.safeParse({ ...base, ...none, resultKind: 'rounds_reps', rounds: 5, extraReps: 0 }).success).toBe(true);
    expect(wodResultOpDataSchema.safeParse({ ...base, ...none, resultKind: 'load', loadKg: 80 }).success).toBe(true);
  });
  it('recusa campo de outro tipo, campo faltando e campo a mais', () => {
    expect(wodResultOpDataSchema.safeParse({ ...base, ...none, resultKind: 'time', timeMs: 600000, loadKg: 80 }).success).toBe(false);
    expect(wodResultOpDataSchema.safeParse({ ...base, ...none, resultKind: 'rounds_reps', rounds: 5 }).success).toBe(false);
    expect(wodResultOpDataSchema.safeParse({ ...base, ...none, resultKind: 'time', timeMs: 600000, athleteId: base.wodId }).success).toBe(false);
  });
});
