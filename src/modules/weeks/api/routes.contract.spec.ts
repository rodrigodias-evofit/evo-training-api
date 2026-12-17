import { describe, expect, it } from 'vitest';
import { messages } from '../../../platform/errors/index.js';
import { openapi, type Json } from '../../../testing/contract-compare.js';

// Inventário das rotas 47 a 58 e 62: método, caminho, papel, código de sucesso, erros exatos por código HTTP e onde há `details`.
// Rotas 59 e 60 (PDF, HIST-ET-017) ainda não existem; o campo `pdf` do WeekVersionDto e `pdfStatus` da aprovação deixam o espaço pronto.
const AUTH = ['AUTH_REQUIRED', 'AUTH_SESSION_REVOKED'];
const VF = ['VALIDATION_FAILED'];
const IDEM = ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REUSED'];
const base = { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'] };

interface Expected { n: number; key: string; roles: string[]; success: number; errors: Record<number, string[]>; details: number[]; idempotency: 'required' | 'optional' | 'none' }
const expected: Expected[] = [
  { n: 47, key: 'get /v1/athletes/{athleteId}/weeks/intent-options', roles: ['coach'], success: 200, errors: base, details: [], idempotency: 'none' },
  {
    n: 48, key: 'post /v1/athletes/{athleteId}/weeks', roles: ['coach'], success: 202, details: [409, 422], idempotency: 'required',
    errors: {
      ...base, 402: ['AI_BUDGET_EXCEEDED'],
      409: ['WEEK_OVERLAP', 'INJURY_NEEDS_MANUAL_PLAN', 'RESTRICTION_CONFIRM_REQUIRED', 'IDEMPOTENCY_IN_PROGRESS'],
      422: ['PROFILE_INCOMPLETE', 'WEEK_RULE_VIOLATION', 'VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REUSED'],
      429: ['AI_USER_LIMIT', 'RATE_LIMITED'],
    },
  },
  { n: 49, key: 'get /v1/athletes/{athleteId}/weeks', roles: ['athlete', 'coach'], success: 200, errors: { ...base, 422: VF }, details: [], idempotency: 'none' },
  { n: 50, key: 'get /v1/week-versions/{versionId}', roles: ['athlete', 'coach'], success: 200, errors: base, details: [], idempotency: 'none' },
  {
    n: 51, key: 'put /v1/week-versions/{versionId}/content', roles: ['coach'], success: 200, details: [409, 422], idempotency: 'optional',
    errors: { ...base, 409: ['REVISION_CONFLICT', 'WEEK_NOT_EDITABLE', 'WEEK_GENERATING', 'IDEMPOTENCY_IN_PROGRESS'], 422: IDEM, 428: ['PRECONDITION_REQUIRED'] },
  },
  { n: 52, key: 'post /v1/week-versions/{versionId}/validate', roles: ['coach'], success: 200, errors: { ...base, 422: VF }, details: [422], idempotency: 'none' },
  { n: 53, key: 'get /v1/week-versions/{versionId}/diff', roles: ['coach'], success: 200, errors: base, details: [], idempotency: 'none' },
  {
    n: 54, key: 'put /v1/week-versions/{versionId}/change-decisions', roles: ['coach'], success: 200, details: [409], idempotency: 'optional',
    errors: { ...base, 409: ['CHANGE_NOT_PENDING', 'WEEK_NOT_EDITABLE', 'REVISION_CONFLICT', 'WEEK_GENERATING', 'IDEMPOTENCY_IN_PROGRESS'], 422: IDEM },
  },
  { n: 55, key: 'post /v1/week-versions/{versionId}/submit', roles: ['coach'], success: 200, errors: { ...base, 409: ['WEEK_NOT_EDITABLE', 'WEEK_GENERATING'] }, details: [409], idempotency: 'none' },
  {
    n: 56, key: 'post /v1/week-versions/{versionId}/approve', roles: ['coach'], success: 200, details: [409, 422], idempotency: 'required',
    errors: {
      ...base, 409: ['WEEK_NOT_EDITABLE', 'WEEK_GENERATING', 'RESTRICTION_CONFIRM_REQUIRED', 'IDEMPOTENCY_IN_PROGRESS'],
      422: ['WEEK_RULE_VIOLATION', 'WEEK_PENDING_CHANGES', 'WARNING_NOT_CONFIRMED', 'VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REUSED'],
    },
  },
  {
    n: 57, key: 'post /v1/week-versions/{versionId}/new-version', roles: ['coach'], success: 201, details: [409], idempotency: 'required',
    errors: { ...base, 409: ['WEEK_OPEN_VERSION_EXISTS', 'WEEK_NOT_PUBLISHED', 'IDEMPOTENCY_IN_PROGRESS'], 422: IDEM },
  },
  { n: 58, key: 'delete /v1/week-versions/{versionId}', roles: ['coach'], success: 204, errors: { ...base, 409: ['WEEK_NOT_EDITABLE'] }, details: [409], idempotency: 'none' },
  { n: 62, key: 'get /v1/athletes/me/weeks/current', roles: ['athlete'], success: 200, errors: { 401: AUTH, 403: ['FORBIDDEN'] }, details: [], idempotency: 'none' },
];

const opOf = (key: string): Json => {
  const [method, path] = key.split(' ') as [string, string];
  return openapi.paths[path]![method] as Json;
};
const codesIn = (description: string): string[] => [...description.matchAll(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b|\b[A-Z]{4,}\b/g)].map((m) => m[0]);

describe.each(expected)('rota $n $key', (e) => {
  const op = (): Json => opOf(e.key);
  const responses = (): Record<string, Json> => op().responses as Record<string, Json>;
  it('papel, autenticação e código de sucesso', () => {
    expect(op()['x-roles']).toEqual(e.roles);
    expect(op().security).toEqual([{ bearerAuth: [] }]);
    expect(Object.keys(responses()).filter((c) => c.startsWith('2')).map(Number)).toEqual([e.success]);
  });
  it('erros: os códigos HTTP e os códigos de erro exatos', () => {
    const statuses = Object.keys(responses()).map(Number).filter((c) => c >= 400 && c !== 500).sort((a, b) => a - b);
    const want = Object.keys(e.errors).map(Number).sort((a, b) => a - b);
    const withCommon429 = statuses.includes(429) && !want.includes(429) ? want.concat(429).sort((a, b) => a - b) : want;
    expect(statuses).toEqual(withCommon429);
    for (const [status, codes] of Object.entries(e.errors)) {
      expect(codesIn(String(responses()[status]!.description)).sort(), `${e.key} ${status}`).toEqual([...codes].sort());
    }
    expect(responses()['500']).toBeDefined();
    expect(responses()['429']).toBeDefined();
  });
  it('x-details-item só onde o erro leva details', () => {
    const withItem = Object.entries(responses()).filter(([, r]) => r['x-details-item']).map(([c]) => Number(c)).sort();
    expect(withItem).toEqual([...e.details].sort());
  });
  it('Idempotency-Key', () => {
    const p = ((op().parameters as Json[] | undefined) ?? []).find((x) => x.name === 'Idempotency-Key');
    if (e.idempotency === 'none') expect(p).toBeUndefined();
    else expect(p).toMatchObject({ in: 'header', required: e.idempotency === 'required' });
  });
  it('nenhum 501 provisório entra no contrato', () => {
    expect(Object.keys(responses())).not.toContain('501');
  });
});

describe('todos os códigos de erro das rotas existem em ErrorCode e têm mensagem', () => {
  it('cada código citado nas respostas tem mensagem em português', () => {
    const used = new Set(expected.flatMap((e) => Object.values(e.errors).flat()));
    for (const code of used) expect((messages as Record<string, string>)[code], code).toBeTruthy();
    for (const code of ['REVISION_CONFLICT', 'PRECONDITION_REQUIRED', 'WEEK_NOT_EDITABLE', 'WEEK_GENERATING', 'CHANGE_NOT_PENDING', 'WEEK_PENDING_CHANGES', 'WARNING_NOT_CONFIRMED']) {
      expect(used.has(code), code).toBe(true);
    }
  });
});

describe('REVISION_CONFLICT traz o que a tela precisa para se recuperar', () => {
  it('currentRevision, currentState e updatedAt, na rota 51 e na 54', () => {
    for (const key of ['put /v1/week-versions/{versionId}/content', 'put /v1/week-versions/{versionId}/change-decisions']) {
      const item = ((opOf(key).responses as Json)['409'] as Json)['x-details-item'] as { oneOf: Array<Json> };
      const conflict = item.oneOf.find((o) => o.title === 'REVISION_CONFLICT')!;
      expect(conflict.required).toEqual(['currentRevision', 'currentState', 'updatedAt']);
    }
  });
  it('a rota 51 devolve a revisão nova e a árvore gravada', () => {
    const saved = openapi.components.schemas.ContentSavedResponse as Json;
    expect(saved.required).toEqual(['revision', 'validation', 'version']);
    expect(((saved.properties as Json).revision as Json).minimum).toBe(2);
  });
});

describe('o treinador lê o que cada tela precisa sem rota nova', () => {
  const props = (n: string) => Object.keys(((openapi.components.schemas[n] as Json).properties as Json) ?? {});
  it('editor: 7 dias com data, estado de geração, falha da IA, PDF, entrega e revisão', () => {
    expect(props('WeekVersionDto')).toEqual(expect.arrayContaining(['days', 'generation', 'pdf', 'deliveredAt', 'revision', 'pendingChangeCount', 'approvedByName']));
    expect(props('WeekDayDto')).toEqual(expect.arrayContaining(['dayIndex', 'date', 'parts']));
    expect(props('WeekGeneration')).toEqual(['status', 'failureCode', 'finishedAt']);
  });
  it('formulário de nova semana: recomendada, motivos, semana anterior, ficha e caixa de restrições', () => {
    expect(props('IntentOptionsResponse')).toEqual(
      expect.arrayContaining(['recommended', 'reasons', 'options', 'previousPublished', 'profileMissing', 'restrictionConfirmRequired', 'today']),
    );
  });
  it('diferença: valor antigo e novo, trocado e resumo', () => {
    expect(props('DiffItem')).toEqual(expect.arrayContaining(['before', 'after', 'previousExerciseName', 'category']));
    expect(props('DiffResponse')).toEqual(expect.arrayContaining(['counts', 'items', 'summaryText']));
  });
  it('aluno: dia de hoje no fuso da equipe e aviso de republicação', () => {
    expect(props('AthleteCurrentWeekResponse')).toEqual(expect.arrayContaining(['today', 'timezone', 'todayDayIndex', 'republished']));
  });
});
