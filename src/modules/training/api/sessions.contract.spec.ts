import { describe, expect, it } from 'vitest';
import { AUTH, describeRoutes, opOf, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  alertIdParamSchema, athleteRefParamSchema, listPainAlertsQuerySchema, listSessionsQuerySchema, painAlertItemSchema, painAlertPageSchema, sessionDetailSchema,
  sessionIdParamSchema, sessionListItemSchema, sessionPageSchema, sessionSetSchema,
} from './sessions.dto.js';

// Rotas 65 a 68 (HIST-ET-018). O contrato sai antes dos controladores (pendingS4 em test/authz/matrix.ts).
const VF = ['VALIDATION_FAILED'];
const expected: ExpectedRoute[] = [
  { n: 65, key: 'get /v1/athletes/{athleteId}/sessions', roles: ['athlete', 'coach'], success: 200, details: [], idempotency: 'none', errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'], 422: VF } },
  { n: 66, key: 'get /v1/sessions/{sessionId}', roles: ['athlete', 'coach'], success: 200, details: [], idempotency: 'none', errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'] } },
  { n: 67, key: 'get /v1/pain-alerts', roles: ['coach'], success: 200, details: [], idempotency: 'none', health: ['health'], errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'] } },
  { n: 68, key: 'post /v1/pain-alerts/{alertId}/seen', roles: ['coach'], success: 204, details: [403], idempotency: 'none', health: ['health'], errors: { 400: VF, 401: AUTH, 403: ['CONSENT_REQUIRED', 'FORBIDDEN'], 404: ['NOT_FOUND'] } },
];
describeRoutes(expected);

const schemas = openapi.components.schemas as Record<string, Json>;
const cases: ContractCase[] = [
  ['SessionListItem', sessionListItemSchema, 'output'],
  ['SessionPage', sessionPageSchema, 'output'],
  ['SessionSet', sessionSetSchema, 'output'],
  ['SessionDetail', sessionDetailSchema, 'output'],
  ['PainAlertItem', painAlertItemSchema, 'output'],
  ['PainAlertPage', painAlertPageSchema, 'output'],
];

describe('contrato OpenAPI das sessões e dos alertas de dor diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros de caminho e de consulta', () => {
    expect(paramsFromContract('/v1/athletes/{athleteId}/sessions', 'get', 'path')).toEqual(fromZod(athleteRefParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/sessions', 'get', 'query')).toEqual(fromZod(listSessionsQuerySchema, 'input'));
    expect(paramsFromContract('/v1/sessions/{sessionId}', 'get', 'path')).toEqual(fromZod(sessionIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/pain-alerts', 'get', 'query')).toEqual(fromZod(listPainAlertsQuerySchema, 'input'));
    expect(paramsFromContract('/v1/pain-alerts/{alertId}/seen', 'post', 'path')).toEqual(fromZod(alertIdParamSchema, 'input'));
  });
  it('listas: limit padrão 50, de 1 a 100; datas e cursor; unseen só aceita true', () => {
    expect(listSessionsQuerySchema.parse({}).limit).toBe(50);
    expect(listSessionsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(listSessionsQuerySchema.safeParse({ from: '2027-03-01', to: '2027-03-07' }).success).toBe(true);
    expect(listSessionsQuerySchema.safeParse({ from: '01/03/2027' }).success).toBe(false);
    expect(listPainAlertsQuerySchema.safeParse({ unseen: 'true' }).success).toBe(true);
    expect(listPainAlertsQuerySchema.safeParse({}).success).toBe(true);
    expect(listPainAlertsQuerySchema.safeParse({ unseen: 'false' }).success).toBe(false);
  });
});

describe('o treinador nunca lê lesão por estas rotas', () => {
  const reach = (name: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(name)) return seen;
    seen.add(name);
    const refs = (n: unknown): string[] => (n === null || typeof n !== 'object' ? [] : [...(typeof (n as Json).$ref === 'string' ? [((n as Json).$ref as string).split('/').pop()!] : []), ...Object.values(n as Json).flatMap(refs)]);
    for (const r of refs(schemas[name])) reach(r, seen);
    return seen;
  };
  const props = (names: Iterable<string>): string[] => [...names].flatMap((n) => Object.keys((schemas[n]!.properties as Json | undefined) ?? {}));
  it('nenhum campo de lesão, região, diagnóstico ou gravidade nas respostas das rotas 65 a 68', () => {
    const all = ['SessionPage', 'SessionDetail', 'PainAlertPage'].flatMap((n) => [...reach(n)]);
    expect(props(all).filter((p) => /injur|lesao|region|diagn|sever|gravidade|cause|causa/i.test(p))).toEqual([]);
  });
  it('só a rota 66 devolve o texto livre da sessão, e só a 67 devolve a nota do alerta', () => {
    expect(props(reach('SessionPage')).filter((p) => p === 'note')).toEqual([]);
    expect(props(reach('SessionDetail')).filter((p) => p === 'note')).toEqual(['note']);
    expect(props(reach('PainAlertPage')).filter((p) => p === 'note')).toEqual(['note']);
  });
  it('a nota do alerta é anulável e só vem com a autorização health (descrição)', () => {
    expect(String(((schemas.PainAlertItem!.properties as Json).note as Json).description)).toContain('autorização health');
    expect(String(opOf('get /v1/pain-alerts').description)).toContain('uma lista vazia não diz nada sobre nenhum aluno');
  });
  it('a lista de alertas e a marcação não têm hora do aparelho: createdAt é do servidor', () => {
    expect(Object.keys(schemas.PainAlertItem!.properties as Json)).not.toContain('performedAt');
    expect(Object.keys(schemas.PainAlertItem!.properties as Json)).not.toContain('startedAt');
    expect(String(((schemas.PainAlertItem!.properties as Json).createdAt as Json).description)).toContain('servidor');
  });
});

describe('sessão numa versão substituída continua valendo', () => {
  it('as rotas 65 e 66 trazem madeOnSupersededVersion e a descrição diz que o treino vale', () => {
    expect((schemas.SessionListItem!.properties as Json).madeOnSupersededVersion).toBeDefined();
    expect((schemas.SessionDetail!.properties as Json).madeOnSupersededVersion).toBeDefined();
    expect(String(((schemas.SessionListItem!.properties as Json).madeOnSupersededVersion as Json).description)).toContain('O treino vale');
  });
  it('a ordem usa o dia de startedAt e depois receivedAt (hora do servidor)', () => {
    const d = String(opOf('get /v1/athletes/{athleteId}/sessions').description);
    expect(d).toContain('receivedAt');
    expect(d).toContain('startedAt vem do aparelho; receivedAt vem do servidor');
  });
});
