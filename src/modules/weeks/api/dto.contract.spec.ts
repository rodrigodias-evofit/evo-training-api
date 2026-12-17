import { describe, expect, it } from 'vitest';
import { INTENTS, countByCategory, nextPhase, reasonForIntent, RULES, BLOCK_KINDS, FORMAT_CODES, LOAD_KINDS } from '../../../method/index.js';
import type { Intent, Phase } from '../../../method/index.js';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  AI_REQUEST_STATUSES, CHANGE_CATEGORIES, INTENT_DISABLED_CODES, PDF_STATUSES, PHASE_CODES, WARNING_IDS,
  athleteIdParamSchema, athleteRefParamSchema, createWeekRequestSchema, createWeekResponseSchema, emptyBodySchema, ifMatchHeaderSchema, intentOptionSchema,
  intentOptionsQuerySchema, intentOptionsResponseSchema, itemChangeSchema, listWeeksQuerySchema, versionIdParamSchema, weekBlockSchema, weekDaySchema,
  weekGenerationSchema, weekItemSchema, weekListItemSchema, weekListPageSchema, weekPdfStateSchema, weekVersionSchema,
} from './dto.js';

// Rotas 47, 48, 49, 50, 55 e 58 (HIST-ET-013) e os blocos reaproveitados pelas rotas 51 a 57 e 62.
const cases: ContractCase[] = [
  ['EmptyBody', emptyBodySchema, 'input'],
  ['IntentOption', intentOptionSchema, 'output'],
  ['IntentOptionsResponse', intentOptionsResponseSchema, 'output'],
  ['CreateWeekRequest', createWeekRequestSchema, 'input'],
  ['CreateWeekResponse', createWeekResponseSchema, 'output'],
  ['WeekListItem', weekListItemSchema, 'output'],
  ['WeekListPage', weekListPageSchema, 'output'],
  ['ItemChange', itemChangeSchema, 'output'],
  ['WeekItemDto', weekItemSchema, 'output'],
  ['WeekBlockDto', weekBlockSchema, 'output'],
  ['WeekDayDto', weekDaySchema, 'output'],
  ['WeekGeneration', weekGenerationSchema, 'output'],
  ['WeekPdfState', weekPdfStateSchema, 'output'],
  ['WeekVersionDto', weekVersionSchema, 'output'],
];

describe('contrato OpenAPI da semana (rotas 47 a 50, 55 e 58) diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros: athleteId e versionId, startDate (rota 47) e from, to, cursor, limit (rota 49)', () => {
    expect(paramsFromContract('/v1/athletes/{athleteId}/weeks/intent-options', 'get', 'path')).toEqual(fromZod(athleteIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/weeks/intent-options', 'get', 'query')).toEqual(fromZod(intentOptionsQuerySchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/weeks', 'post', 'path')).toEqual(fromZod(athleteIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/weeks', 'get', 'path')).toEqual(fromZod(athleteRefParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/weeks', 'get', 'query')).toEqual(fromZod(listWeeksQuerySchema, 'input'));
    for (const [path, method] of [['/v1/week-versions/{versionId}', 'get'], ['/v1/week-versions/{versionId}', 'delete'], ['/v1/week-versions/{versionId}/submit', 'post']] as const) {
      expect(paramsFromContract(path, method, 'path'), `${method} ${path}`).toEqual(fromZod(versionIdParamSchema, 'input'));
    }
  });
});

describe('vocabulário: o contrato usa só os códigos do motor (L-36)', () => {
  const schemas = openapi.components.schemas as Record<string, Json>;
  const enumOf = (schema: string, prop: string): unknown[] => (((schemas[schema]!.properties as Json)[prop]) as Json).enum as unknown[];
  const sorted = (xs: readonly unknown[]) => [...xs].sort();

  it('intenções: INTENTS, na ordem do motor', () => {
    expect(enumOf('CreateWeekRequest', 'intent')).toEqual([...INTENTS]);
    expect(enumOf('IntentOption', 'intent')).toEqual([...INTENTS]);
    expect(enumOf('IntentOptionsResponse', 'recommended')).toEqual([...INTENTS]);
  });
  it('fases: as que nextPhase devolve, e nenhuma a mais', () => {
    const all = new Set<Phase>();
    for (const prev of [null, ...PHASE_CODES] as Array<Phase | null>) {
      for (const intent of INTENTS) for (const injured of [false, true]) {
        const p = nextPhase(prev, intent as Intent, injured);
        if (p) all.add(p);
      }
    }
    expect(sorted(PHASE_CODES)).toEqual(sorted([...all]));
    expect(enumOf('WeekVersionDto', 'phase')).toEqual([...PHASE_CODES]);
  });
  it('motivos de intenção recusada: os do motor mais NO_ONE_RM_FOR_PEAK', () => {
    const seen = new Set<string>();
    for (const prev of [null, ...PHASE_CODES] as Array<Phase | null>) {
      for (const intent of INTENTS) for (const injured of [false, true]) seen.add(reasonForIntent(prev, intent as Intent, injured));
    }
    seen.delete('ok');
    expect(sorted([...INTENT_DISABLED_CODES])).toEqual(sorted([...seen, 'NO_ONE_RM_FOR_PEAK']));
    const prop = ((schemas.IntentOption!.properties as Json).disabledCode as Json).enum as unknown[];
    expect(prop).toEqual([...INTENT_DISABLED_CODES, null]);
  });
  it('tipos de bloco, formatos e tipos de carga', () => {
    expect(enumOf('WeekBlockDto', 'kind')).toEqual([...BLOCK_KINDS]);
    expect(enumOf('WeekBlockDto', 'format')).toEqual([...FORMAT_CODES, null]);
    expect(enumOf('WeekItemDto', 'loadKind')).toEqual([...LOAD_KINDS]);
  });
  it('categorias de mudança: as 7 do motor', () => {
    expect(sorted(CHANGE_CATEGORIES)).toEqual(sorted(Object.keys(countByCategory([]))));
    expect(enumOf('DiffItem', 'category')).toEqual([...CHANGE_CATEGORIES]);
    expect(Object.keys(schemas.DiffCounts!.properties as Json)).toEqual(Object.keys(countByCategory([])));
  });
  it('regras: R01 a R12 e W01 a W05, com os códigos do motor, e os avisos em ordem', () => {
    expect(enumOf('ViolationDto', 'rule')).toEqual(RULES.map((r) => r.id));
    expect(enumOf('ViolationDto', 'code')).toEqual(RULES.map((r) => r.code));
    expect(WARNING_IDS).toEqual(RULES.filter((r) => r.severity === 'warning').map((r) => r.id));
    expect(((schemas.WeekVersionDto!.properties as Json).warningsAck as Json).items).toEqual({ type: 'string', enum: [...WARNING_IDS] });
  });
  it('estado do pedido de IA e do PDF', () => {
    expect(enumOf('WeekGeneration', 'status')).toEqual([...AI_REQUEST_STATUSES]);
    expect(enumOf('WeekPdfState', 'status')).toEqual([...PDF_STATUSES]);
    expect(AI_REQUEST_STATUSES).toEqual((((schemas.AiRequestStatus!.properties as Json).status) as Json).enum);
  });
});

describe('o que o Zod aceita e recusa', () => {
  const body = { startDate: '2027-02-01', intent: 'progredir', startedFrom: 'ai' };
  it('rota 48: corpo válido, campo a mais, data impossível e intenção fora do motor', () => {
    expect(createWeekRequestSchema.safeParse(body).success).toBe(true);
    expect(createWeekRequestSchema.safeParse({ ...body, restrictionConfirmed: true }).success).toBe(true);
    expect(createWeekRequestSchema.safeParse({ ...body, weekId: 'x' }).success).toBe(false);
    expect(createWeekRequestSchema.safeParse({ ...body, startDate: '2027-02-30' }).success).toBe(false);
    expect(createWeekRequestSchema.safeParse({ ...body, intent: 'rounds' }).success).toBe(false);
    expect(createWeekRequestSchema.safeParse({ ...body, startedFrom: 'manual' }).success).toBe(false);
  });
  it('cabeçalho If-Match: inteiro positivo sem aspas', () => {
    const ok = (v: string) => ifMatchHeaderSchema.safeParse(v).success;
    expect(['1', '7', '120'].map(ok)).toEqual([true, true, true]);
    expect(['0', '03', '"3"', '-1', '1.5', ''].map(ok)).toEqual([false, false, false, false, false, false]);
    const param = ((openapi.paths['/v1/week-versions/{versionId}/content']!.put as Json).parameters as Json[]).find((p) => p.name === 'If-Match')!;
    expect(param).toMatchObject({ in: 'header', required: true });
    expect(fromZod(ifMatchHeaderSchema, 'input')).toEqual({ type: 'string', pattern: (param.schema as Json).pattern });
  });
  it('rota 49: limit padrão 50, de 1 a 100', () => {
    expect(listWeeksQuerySchema.parse({}).limit).toBe(50);
    expect(listWeeksQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(listWeeksQuerySchema.safeParse({ from: '2027-01-04', to: '2027-03-01' }).success).toBe(true);
    expect(listWeeksQuerySchema.safeParse({ from: '04/01/2027' }).success).toBe(false);
  });
  it('as rotas 55 e 58 não aceitam corpo com campo', () => {
    expect(emptyBodySchema.safeParse({}).success).toBe(true);
    expect(emptyBodySchema.safeParse({ state: 'in_review' }).success).toBe(false);
  });
});
