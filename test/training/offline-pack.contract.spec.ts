import { describe, expect, it } from 'vitest';
import { athleteWeekSchema } from '../../src/modules/weeks/api/approve.dto.js';
import { OFFLINE_PACK_HEADERS, PACK_CONSENT_KINDS, PACK_CONSENT_STATES, makeOfflinePackSchema, packSessionSchema } from '../../src/modules/training/api/pack.dto.js';
import { RESERVED_PACK_KEYS } from '../../src/platform/sync/sync-registry.js';
import { fromContract, fromZod, openapi, type Json } from '../../src/testing/contract-compare.js';
import { AUTH, describeRoutes, opOf, type ExpectedRoute } from '../support/route-contract.js';

// Rota 63 (HIST-ET-018). Este teste mora em test/ porque precisa do esquema da semana (módulo `weeks`), que `training` só importa pelo `index.js`.
const expected: ExpectedRoute[] = [
  { n: 63, key: 'get /v1/athletes/me/offline-pack', roles: ['athlete'], success: 200, details: [], idempotency: 'none', errors: { 401: AUTH, 403: ['FORBIDDEN'] } },
];
describeRoutes(expected);

const schemas = openapi.components.schemas as Record<string, Json>;
const packSchema = makeOfflinePackSchema(athleteWeekSchema);

describe('contrato OpenAPI do pacote sem internet diz o mesmo que o Zod', () => {
  it('OfflinePack', () => {
    expect(fromContract('OfflinePack')).toEqual(fromZod(packSchema, 'output'));
  });
  it('sessão recente', () => {
    expect(fromContract('OfflinePackSession')).toEqual(fromZod(packSessionSchema, 'output'));
  });
  it('o pacote leva a semana no formato do aluno (AthleteWeekDto) e nenhum dado de revisão', () => {
    const weeks = ((schemas.OfflinePack!.properties as Json).weeks as Json).properties as Json;
    expect(JSON.stringify(weeks.current)).toContain('AthleteWeekDto');
    expect(JSON.stringify(weeks.next)).toContain('AthleteWeekDto');
    expect(JSON.stringify(schemas.OfflinePack)).not.toContain('WeekVersionDto');
  });
  it('as chaves do pacote são as reservadas do registro', () => {
    expect(Object.keys(schemas.OfflinePack!.properties as Json).sort()).toEqual([...RESERVED_PACK_KEYS].sort());
    expect(schemas.OfflinePack!.additionalProperties).toBe(true);
  });
  it('as seis autorizações e os cinco estados', () => {
    expect(Object.keys(schemas.OfflinePackConsents!.properties as Json)).toEqual([...PACK_CONSENT_KINDS]);
    for (const k of PACK_CONSENT_KINDS) expect((((schemas.OfflinePackConsents!.properties as Json)[k]) as Json).enum).toEqual([...PACK_CONSENT_STATES]);
  });
});

describe('cabeçalhos, 304 e dados que o pacote não leva', () => {
  const get = (): Json => opOf('get /v1/athletes/me/offline-pack');
  it('200 com ETag e Cache-Control; 304 sem corpo; If-None-Match opcional', () => {
    const r = get().responses as Json;
    expect(Object.keys((r['200'] as Json).headers as Json).sort()).toEqual(['Cache-Control', 'ETag']);
    expect(r['304']).toBeDefined();
    expect((r['304'] as Json).content).toBeUndefined();
    expect(((get().parameters as Json[]).find((p) => p.name === 'If-None-Match')) as Json).toMatchObject({ in: 'header', required: false });
    expect(OFFLINE_PACK_HEADERS.cacheControl).toBe('private, no-cache');
    expect(OFFLINE_PACK_HEADERS.etag('ab')).toBe('"ab"');
  });
  it('não leva lesão, medida, refeição, foto, nota de sessão nem nota de dor (nenhum campo com esses nomes)', () => {
    const names: string[] = [];
    const walk = (n: unknown): void => {
      if (n === null || typeof n !== 'object') return;
      const o = n as Json;
      if (o.properties) for (const [k, v] of Object.entries(o.properties as Json)) { names.push(k); walk(v); }
      for (const v of Object.values(o)) walk(v);
    };
    for (const n of ['OfflinePack', 'OfflinePackSession', 'OfflinePackSet', 'OfflinePackConsents', 'OfflinePackProfile', 'OfflinePackExercise']) walk(schemas[n]);
    expect(names.filter((p) => !(PACK_CONSENT_KINDS as readonly string[]).includes(p) && /injur|lesao|region|measure|meal|photo|^note$|pain/i.test(p))).toEqual([]);
  });
  it('a descrição diz que o ETag não inclui generatedAt, que só granted autoriza gravar dor e que o pacote é trocado por inteiro', () => {
    const d = String(get().description);
    expect(d).toContain('sem generatedAt');
    expect(d).toContain('consents.health igual a granted');
    expect(d).toContain('stale vale como não concedida');
    expect(d).toContain('troca o pacote inteiro');
    expect(d).toContain('generatedAt é a hora do servidor');
  });
  it('a rota não leva x-health: só o estado das autorizações vai no pacote (@NoHealth)', () => {
    expect(get()['x-health']).toBeUndefined();
  });
  it('o pacote aceita seção de outro módulo e recusa nada além do tipo das chaves reservadas', () => {
    const base = {
      schemaVersion: 1, generatedAt: '2027-03-01T10:00:00.000Z', team: { name: 'Equipe Exemplo', accentHex: null, timezone: 'America/Sao_Paulo' },
      athlete: { id: 'a3d8f0c4-7a52-4b6e-9d63-1c2e0b5f8a71', name: 'Aluno Exemplo' }, profile: { goal: null, level: null, daysPerWeek: null, minutesPerSession: null },
      consents: { health: 'stale', health_diary: 'none', meal_ai: 'none', album: 'none', album_coach: 'none', bodyfat: 'none' },
      weeks: { current: null, next: null }, exercises: [], recentSessions: [],
    };
    expect(packSchema.safeParse(base).success).toBe(true);
    expect(packSchema.safeParse({ ...base, wods: [] }).success).toBe(true);
    expect(packSchema.safeParse({ ...base, consents: { ...base.consents, health: 'never' } }).success, 'never vira none no pacote').toBe(false);
    expect(packSchema.safeParse({ ...base, recentSessions: Array.from({ length: 6 }, () => ({})) }).success).toBe(false);
  });
});
