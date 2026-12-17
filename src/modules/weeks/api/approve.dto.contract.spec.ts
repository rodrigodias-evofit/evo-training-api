import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, openapi, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  approveRequestSchema, approveResponseSchema, athleteBlockSchema, athleteCurrentWeekSchema, athleteDaySchema, athleteItemSchema, athleteWeekSchema, newVersionResponseSchema,
} from './approve.dto.js';

// Rotas 56, 57 e 62 (HIST-ET-015), e a visão do aluno da rota 50.
const cases: ContractCase[] = [
  ['ApproveRequest', approveRequestSchema, 'input'],
  ['ApproveResponse', approveResponseSchema, 'output'],
  ['NewVersionResponse', newVersionResponseSchema, 'output'],
  ['AthleteItemDto', athleteItemSchema, 'output'],
  ['AthleteBlockDto', athleteBlockSchema, 'output'],
  ['AthleteDayDto', athleteDaySchema, 'output'],
  ['AthleteWeekDto', athleteWeekSchema, 'output'],
  ['AthleteCurrentWeekResponse', athleteCurrentWeekSchema, 'output'],
];

describe('contrato OpenAPI da aprovação e da semana do aluno diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
});

describe('rota 56: corpo da aprovação', () => {
  const ok = (v: unknown) => approveRequestSchema.safeParse(v).success;
  it('só W01 a W05, sem repetir, no máximo 5, sem campo a mais', () => {
    expect(ok({ confirmedWarnings: [] })).toBe(true);
    expect(ok({ confirmedWarnings: ['W02', 'W05'], restrictionConfirmed: true })).toBe(true);
    expect(ok({ confirmedWarnings: ['W99', 'x'] })).toBe(false);
    expect(ok({ confirmedWarnings: ['R01'] })).toBe(false);
    expect(ok({ confirmedWarnings: ['W01', 'W01'] })).toBe(false);
    expect(ok({ confirmedWarnings: ['W01', 'W02', 'W03', 'W04', 'W05', 'W05'] })).toBe(false);
    expect(ok({})).toBe(false);
    expect(ok({ confirmedWarnings: [], force: true })).toBe(false);
  });
});

describe('o aluno só recebe versão publicada e nunca dado de revisão', () => {
  const schemas = openapi.components.schemas as Record<string, Json>;
  const refsOf = (n: unknown): string[] => {
    if (n === null || typeof n !== 'object') return [];
    const o = n as Json;
    return [...(typeof o.$ref === 'string' ? [(o.$ref as string).split('/').pop()!] : []), ...Object.values(o).flatMap(refsOf)];
  };
  const closure = (name: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(name)) return seen;
    seen.add(name);
    for (const r of refsOf(schemas[name])) closure(r, seen);
    return seen;
  };
  const propNames = (names: Iterable<string>): Set<string> => {
    const out = new Set<string>();
    for (const n of names) for (const k of Object.keys((schemas[n]!.properties as Json | undefined) ?? {})) out.add(k);
    return out;
  };
  const FORBIDDEN = [
    'source', 'startedFrom', 'origin', 'change', 'retestRecommended', 'revision', 'updatedAt', 'createdBy', 'approvedBy', 'approvedByName', 'approvedAt',
    'warningsAck', 'restrictionConfirmedAt', 'aiRequestId', 'generation', 'pdf', 'phase', 'methodVersion', 'athleteId', 'state', 'pendingChangeCount',
    'exerciseArchived', 'errors', 'warnings', 'violations', 'pending', 'validation', 'rowsPerDay', 'hasOpenDraft', 'openVersionId', 'openState',
  ];
  it('AthleteWeekDto e tudo o que ele alcança não tem campo de revisão, de origem da IA nem de rascunho', () => {
    const reach = closure('AthleteWeekDto');
    expect([...reach].sort()).toEqual(['AthleteBlockDto', 'AthleteDayDto', 'AthleteItemDto', 'AthleteWeekDto']);
    expect([...propNames(reach)].filter((k) => FORBIDDEN.includes(k))).toEqual([]);
  });
  it('a rota 62 só alcança o formato do aluno', () => {
    const op = openapi.paths['/v1/athletes/me/weeks/current']!.get as Json;
    const reach = new Set(refsOf(op.responses).flatMap((r) => [...closure(r)]));
    expect(reach.has('WeekVersionDto')).toBe(false);
    expect(reach.has('ViolationDto')).toBe(false);
    expect(reach.has('ValidationDto')).toBe(false);
    expect([...reach].sort()).toEqual(['ApiError', 'AthleteBlockDto', 'AthleteCurrentWeekResponse', 'AthleteDayDto', 'AthleteItemDto', 'AthleteWeekDto']);
  });
  it('a rota 62 só vale para o aluno e a 50 para treinador e aluno', () => {
    expect((openapi.paths['/v1/athletes/me/weeks/current']!.get as Json)['x-roles']).toEqual(['athlete']);
    expect((openapi.paths['/v1/week-versions/{versionId}']!.get as Json)['x-roles']).toEqual(['athlete', 'coach']);
  });
  it('a lista do aluno (rota 49) não deixa pista de rascunho: a descrição fixa os campos de rascunho em falso ou nulo', () => {
    const d = (openapi.paths['/v1/athletes/{athleteId}/weeks']!.get as Json).description as string;
    expect(d).toContain('hasOpenDraft é sempre false');
    expect(d).toContain('openVersionId e openState são sempre nulos');
  });
  it('só o formato do aluno exige view athlete; só o do treinador exige view coach', () => {
    const view = (n: string) => ((schemas[n]!.properties as Json).view as Json).const;
    expect([view('AthleteWeekDto'), view('WeekVersionDto')]).toEqual(['athlete', 'coach']);
  });
});
