import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  changeDecisionSchema, changeDecisionsRequestSchema, changeDecisionsResponseSchema, contentBodySchema, contentSavedResponseSchema, dayInputSchema, diffCountsSchema,
  diffItemSchema, diffResponseSchema, diffValuesSchema, blockInputSchema, itemInputSchema, pendingChangeSchema, rowsPerDaySchema, validateWeekRequestSchema,
  validationSchema, violationSchema,
} from './content.dto.js';
import { mergeContent, mergedToTreeDays } from '../domain/week-merge.js';
import { versionIdParamSchema } from './dto.js';

// Rotas 51 a 54 (HIST-ET-014).
const cases: ContractCase[] = [
  ['ItemInput', itemInputSchema, 'input'],
  ['BlockInput', blockInputSchema, 'input'],
  ['DayInput', dayInputSchema, 'input'],
  ['ContentBody', contentBodySchema, 'input'],
  ['ValidateWeekRequest', validateWeekRequestSchema, 'input'],
  ['ViolationDto', violationSchema, 'output'],
  ['RowsPerDay', rowsPerDaySchema, 'output'],
  ['ValidationDto', validationSchema, 'output'],
  ['ContentSavedResponse', contentSavedResponseSchema, 'output'],
  ['DiffValues', diffValuesSchema, 'output'],
  ['DiffItem', diffItemSchema, 'output'],
  ['DiffCounts', diffCountsSchema, 'output'],
  ['DiffResponse', diffResponseSchema, 'output'],
  ['ChangeDecision', changeDecisionSchema, 'input'],
  ['ChangeDecisionsRequest', changeDecisionsRequestSchema, 'input'],
  ['PendingChange', pendingChangeSchema, 'output'],
  ['ChangeDecisionsResponse', changeDecisionsResponseSchema, 'output'],
];

describe('contrato OpenAPI da revisão (rotas 51 a 54) diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros de caminho das quatro rotas', () => {
    for (const [path, method] of [
      ['/v1/week-versions/{versionId}/content', 'put'], ['/v1/week-versions/{versionId}/validate', 'post'],
      ['/v1/week-versions/{versionId}/diff', 'get'], ['/v1/week-versions/{versionId}/change-decisions', 'put'],
    ] as const) expect(paramsFromContract(path, method, 'path'), `${method} ${path}`).toEqual(fromZod(versionIdParamSchema, 'input'));
  });
  it('cabeçalhos: If-Match obrigatório na 51 e opcional na 54; Idempotency-Key opcional nas duas', () => {
    const header = (path: string, method: string, name: string) =>
      ((openapi.paths[path]![method] as Json).parameters as Json[]).find((p) => p.name === name);
    expect(header('/v1/week-versions/{versionId}/content', 'put', 'If-Match')).toMatchObject({ in: 'header', required: true });
    expect(header('/v1/week-versions/{versionId}/change-decisions', 'put', 'If-Match')).toMatchObject({ in: 'header', required: false });
    for (const [path, method] of [['/v1/week-versions/{versionId}/content', 'put'], ['/v1/week-versions/{versionId}/change-decisions', 'put']] as const) {
      expect(header(path, method, 'Idempotency-Key'), `${method} ${path}`).toMatchObject({ in: 'header', required: false });
    }
    expect(header('/v1/week-versions/{versionId}/validate', 'post', 'Idempotency-Key')).toBeUndefined();
  });
});

const uuid = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const item = { exerciseId: uuid, sets: 3, reps: 5, perSide: false, durationSec: null, distanceM: null, calories: null, loadKind: 'pct_1rm', loadValue: 80, rpe: null, note: null };
const block = { part: 1, kind: 'strength', title: null, format: null, formatParams: {}, description: null, items: [item] };
const day = (dayIndex: number) => ({ dayIndex, title: null, parts: 1, blocks: [block] });
const withItem = (patch: Record<string, unknown>) => ({ days: [{ ...day(1), blocks: [{ ...block, items: [{ ...item, ...patch }] }] }] });
const withBlock = (patch: Record<string, unknown>) => ({ days: [{ ...day(1), blocks: [{ ...block, ...patch }] }] });
const ok = (v: unknown) => contentBodySchema.safeParse(v).success;

describe('rota 51: o que o corpo aceita e recusa', () => {
  it('aceita o descanso de 1 a 3600 segundos independente da duração da série', () => {
    for (const restSec of [null, 1, 75, 3600]) expect(ok(withItem({ restSec, durationSec: 30 }))).toBe(true);
    for (const restSec of [0, -1, 1.5, 3601, '75']) expect(ok(withItem({ restSec }))).toBe(false);
  });

  it('preserva o descanso se um cliente antigo omitir o campo e permite apagá-lo explicitamente', () => {
    const input = (patch: Record<string, unknown>) => contentBodySchema.parse(withItem(patch)).days;
    const stored = mergedToTreeDays(mergeContent(input({ restSec: 75 }), []).days);
    stored[0]!.blocks[0]!.items[0]!.id = uuid;
    const saved = (patch: Record<string, unknown>) => mergeContent(input({ id: uuid, ...patch }), stored).days[0]!.blocks[0]!.items[0]!.restSec;
    expect(saved({})).toBe(75);
    expect(saved({ restSec: 30 })).toBe(30);
    expect(saved({ restSec: null })).toBeNull();
  });

  it('árvore válida, vazia e com marca de mudança mantida', () => {
    expect(ok({ days: [] })).toBe(true);
    expect(ok({ days: [day(1), day(7)] })).toBe(true);
    expect(ok(withItem({ id: uuid, changeKeep: true }))).toBe(true);
  });
  it('kg não se grava; kind e formato do motor passam, vocabulário antigo não (B10, L-36)', () => {
    expect(ok(withItem({ loadKind: 'kg', loadValue: 60 }))).toBe(false);
    expect(ok(withBlock({ kind: 'skill', format: 'n_rounds', formatParams: { rounds: 5 } }))).toBe(true);
    expect(ok(withBlock({ kind: 'rest' }))).toBe(false);
    expect(ok(withBlock({ format: 'rounds_for_time' }))).toBe(false);
    expect(ok(withBlock({ part: 3 }))).toBe(false);
    expect(ok({ days: [{ ...day(1), parts: 3 }] })).toBe(false);
  });
  it('o cliente não cria marca de mudança (campo a mais é recusado)', () => {
    expect(ok(withItem({ change_state: 'confirmed' }))).toBe(false);
    expect(ok(withItem({ changeState: 'confirmed', changeFrom: 70, changeTo: 80 }))).toBe(false);
    expect(ok(withItem({ origin: 'ai' }))).toBe(false);
    expect(ok({ days: [], override: ['R03'] })).toBe(false);
  });
  it('dia de 1 a 7, sem repetir; no máximo 7 dias, 12 blocos, 40 itens e 100 itens ao todo', () => {
    expect(ok({ days: [day(0)] })).toBe(false);
    expect(ok({ days: [day(8)] })).toBe(false);
    expect(ok({ days: [day(2), day(2)] })).toBe(false);
    expect(ok({ days: [1, 2, 3, 4, 5, 6, 7, 1].map(day) })).toBe(false);
    const many = (n: number) => ({ ...block, items: Array.from({ length: n }, () => item) });
    expect(ok(withBlock({ items: many(40).items }))).toBe(true);
    expect(ok(withBlock({ items: many(41).items }))).toBe(false);
    expect(ok({ days: [{ ...day(1), blocks: Array.from({ length: 13 }, () => block) }] })).toBe(false);
    const hundred = (dayIndex: number, n: number) => ({ ...day(dayIndex), blocks: [many(n)] });
    expect(ok({ days: [hundred(1, 40), hundred(2, 40), hundred(3, 20)] })).toBe(true);
    expect(ok({ days: [hundred(1, 40), hundred(2, 40), hundred(3, 21)] })).toBe(false);
  });
  it('valor de carga por tipo, 2 casas e RPE em passo de 0,5', () => {
    expect(ok(withItem({ loadKind: 'pct_1rm', loadValue: 130 }))).toBe(true);
    expect(ok(withItem({ loadKind: 'pct_1rm', loadValue: 130.5 }))).toBe(false);
    expect(ok(withItem({ loadKind: 'pct_1rm', loadValue: 0.5 }))).toBe(false);
    expect(ok(withItem({ loadKind: 'pct_1rm', loadValue: 82.55 }))).toBe(true);
    expect(ok(withItem({ loadKind: 'pct_1rm', loadValue: 82.555 }))).toBe(false);
    expect(ok(withItem({ loadKind: 'pct_1rm', loadValue: null }))).toBe(true);
    expect(ok(withItem({ loadKind: 'rpe', loadValue: 7.5 }))).toBe(true);
    expect(ok(withItem({ loadKind: 'rpe', loadValue: 7.3 }))).toBe(false);
    expect(ok(withItem({ loadKind: 'rpe', loadValue: 10.5 }))).toBe(false);
    expect(ok(withItem({ loadKind: 'none', loadValue: 5 }))).toBe(false);
    expect(ok(withItem({ loadKind: 'none', loadValue: null }))).toBe(true);
    expect(ok(withItem({ rpe: 8.5 }))).toBe(true);
    expect(ok(withItem({ rpe: 8.2 }))).toBe(false);
  });
  it('limites de séries, repetições, duração, distância, calorias e texto', () => {
    expect(ok(withItem({ sets: 21 }))).toBe(false);
    expect(ok(withItem({ reps: 0 }))).toBe(false);
    expect(ok(withItem({ durationSec: 7201 }))).toBe(false);
    expect(ok(withItem({ distanceM: 100001 }))).toBe(false);
    expect(ok(withItem({ calories: 1001 }))).toBe(false);
    expect(ok(withItem({ note: 'x'.repeat(121) }))).toBe(false);
    expect(ok(withItem({ exerciseId: 'abc' }))).toBe(false);
    expect(ok(withBlock({ title: 'x'.repeat(61) }))).toBe(false);
    expect(ok(withBlock({ description: 'x'.repeat(201) }))).toBe(false);
  });
});

describe('rota 52: corpo opcional', () => {
  it('sem days valida a árvore gravada; com days aplica as mesmas regras da rota 51', () => {
    expect(validateWeekRequestSchema.safeParse({}).success).toBe(true);
    expect(validateWeekRequestSchema.safeParse({ days: [day(1)] }).success).toBe(true);
    expect(validateWeekRequestSchema.safeParse({ days: [day(1), day(1)] }).success).toBe(false);
    expect(validateWeekRequestSchema.safeParse({ days: [], override: true }).success).toBe(false);
  });
});

describe('rota 54: decisões', () => {
  const d = (decision: string) => ({ itemId: uuid, decision });
  it('de 1 a 100, confirm ou revert, sem campo a mais', () => {
    const ok54 = (v: unknown) => changeDecisionsRequestSchema.safeParse(v).success;
    expect(ok54({ decisions: [d('confirm'), d('revert')] })).toBe(true);
    expect(ok54({ decisions: [] })).toBe(false);
    expect(ok54({ decisions: Array.from({ length: 101 }, () => d('confirm')) })).toBe(false);
    expect(ok54({ decisions: Array.from({ length: 100 }, () => d('confirm')) })).toBe(true);
    expect(ok54({ decisions: [d('keep')] })).toBe(false);
    expect(ok54({ decisions: [{ ...d('confirm'), value: 90 }] })).toBe(false);
    expect(ok54({ decisions: [d('confirm')], force: true })).toBe(false);
  });
});

describe('a violação nunca carrega lesão (L-2, L-57)', () => {
  it('nenhum campo do esquema fala de lesão, região ou saúde', () => {
    const names = new Set<string>();
    const walk = (n: unknown): void => {
      if (n === null || typeof n !== 'object') return;
      const o = n as Json;
      for (const k of Object.keys((o.properties as Json | undefined) ?? {})) names.add(k);
      for (const v of Object.values(o)) walk(v);
    };
    const schemas = openapi.components.schemas as Record<string, Json>;
    for (const name of ['ViolationDto', 'ValidationDto', 'RowsPerDay', 'ContentSavedResponse', 'ChangeDecisionsResponse', 'DiffResponse', 'PendingChange']) walk(schemas[name]);
    expect([...names].filter((k) => /injur|lesao|lesão|region|health|saude|saúde|pain|dor/i.test(k))).toEqual([]);
  });
  it('a descrição de detail diz quando R03 e a intenção por lesão podem aparecer e que a região é removida', () => {
    const text = (((openapi.components.schemas.ViolationDto as Json).properties as Json).detail as Json).description as string;
    expect(text).toContain('autorização health vigente');
    expect(text).toContain('injuryRegion');
    expect(text).toMatch(/nunca traz lesão nem região/);
  });
});
