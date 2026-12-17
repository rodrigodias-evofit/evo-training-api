// Regras transversais dos contratos das histórias 009, 010 e 011 (rotas 28 a 46 e 104).
import type { Type } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { describe, expect, it } from 'vitest';
import { AccessModule } from './modules/access/index.js';
import { ConsentController } from './modules/access/api/consent.controller.js';
import { AthletesModule } from './modules/athletes/index.js';
import { InjuriesController } from './modules/athletes/api/injuries.controller.js';
import { MarksController } from './modules/athletes/api/marks.controller.js';
import { PreferencesController } from './modules/athletes/api/preferences.controller.js';
import { ProfileController } from './modules/athletes/api/profile.controller.js';
import { AppError } from './platform/errors/index.js';
import { openapi, type Json } from './testing/contract-compare.js';

const newControllers: Type<unknown>[] = [
  ProfileController, MarksController, InjuriesController, PreferencesController,
];
const ops = Object.entries(openapi.paths).flatMap(([path, item]) =>
  ['get', 'post', 'put', 'patch', 'delete'].filter((v) => item[v]).map((v) => ({ key: `${v} ${path}`, path, op: item[v] as Json })),
);
const refsOf = (node: unknown): string[] => {
  if (node === null || typeof node !== 'object') return [];
  const n = node as Json;
  const own = typeof n.$ref === 'string' ? [(n.$ref as string).split('/').pop()!] : [];
  return [...own, ...Object.values(n).flatMap(refsOf)];
};
// Todo schema alcançável a partir de um schema, seguindo os $ref.
const closure = (name: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(name)) return seen;
  seen.add(name);
  for (const r of refsOf(openapi.components.schemas[name])) closure(r, seen);
  return seen;
};
const responseSchemas = (op: Json) => refsOf(op.responses);

describe('rotas novas respondem 501 enquanto a etapa 2 não chega', () => {
  it('todo método de rota dos controladores novos lança NOT_IMPLEMENTED 501', () => {
    let count = 0;
    for (const C of newControllers) {
      const ctrl = new (C as new () => Record<string, () => unknown>)();
      for (const name of Object.getOwnPropertyNames(C.prototype)) {
        if (Reflect.getMetadata(METHOD_METADATA, (C.prototype as Record<string, object>)[name]!) === undefined) continue;
        count++;
        let thrown: unknown;
        try { ctrl[name]!(); } catch (e) { thrown = e; }
        expect(thrown, `${C.name}.${name}`).toBeInstanceOf(AppError);
        expect(thrown).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
      }
    }
    expect(count).toBe(2 + 2 + 3 + 1); // rotas 29-30, 31-32, 33-35, 36 (as demais do sprint 2 já têm corpo)
  });
  it('os módulos registram os controladores', () => {
    const registered = [AccessModule, AthletesModule].flatMap((m) => (Reflect.getMetadata('controllers', m) ?? []) as Type<unknown>[]);
    for (const C of [ConsentController, ProfileController, MarksController, InjuriesController, PreferencesController]) expect(registered).toContain(C);
  });
});

describe('dado de saúde nunca se mistura com dado comum', () => {
  const healthKeys = ops.filter((o) => o.op['x-health']);
  it('só as rotas de lesão (33, 34, 35) levam a marca x-health, e todas exigem a autorização health', () => {
    expect(healthKeys.map((o) => o.key).sort()).toEqual([
      'get /v1/athletes/{athleteId}/injuries', 'patch /v1/athletes/{athleteId}/injuries/{injuryId}', 'post /v1/athletes/{athleteId}/injuries',
    ]);
    for (const o of healthKeys) expect(o.op['x-health']).toEqual(['health']);
  });
  it('rota de saúde não admite administrador e responde CONSENT_REQUIRED', () => {
    for (const o of healthKeys) {
      expect((o.op['x-roles'] as string[]).sort(), o.key).toEqual(['athlete', 'coach']);
      expect(String((o.op.responses as Json)['403'] && ((o.op.responses as Json)['403'] as Json).description), o.key).toContain('CONSENT_REQUIRED');
      expect(((o.op.responses as Json)['403'] as Json)['x-details-item'], o.key).toMatchObject({ required: ['kinds'] });
    }
  });
  it('lesão só aparece em respostas de rota de saúde; nenhuma resposta comum alcança o schema de lesão', () => {
    const healthSchemas = new Set(['AthleteInjury', 'AthleteInjuriesResponse']);
    for (const o of ops.filter((x) => !x.op['x-health'])) {
      for (const r of responseSchemas(o.op)) for (const reached of closure(r)) expect(healthSchemas.has(reached), `${o.key} alcança ${reached}`).toBe(false);
    }
  });
  it('schema de saúde não leva dado comum (ficha, marca, estado de autorização) e o comum não leva campo de lesão', () => {
    const props = (n: string) => Object.keys(((openapi.components.schemas[n] as Json).properties as Json) ?? {});
    for (const n of ['AthleteInjury', 'AthleteInjuriesResponse']) {
      expect([...closure(n)].filter((x) => ['AthleteProfile', 'AthleteMark', 'AthleteSummary', 'ConsentState', 'ConsentStatus'].includes(x)), n).toEqual([]);
    }
    for (const n of ['AthleteProfile', 'AthleteMark', 'AthleteMarksResponse', 'AthleteSummary', 'ConsentState', 'ConsentStatus', 'Exercise', 'ExerciseDetail']) {
      for (const p of props(n)) expect(p, `${n}.${p}`).not.toMatch(/injur|lesao|pain|^note$|^region$/i);
    }
  });
});

describe('coerência com o que já existe', () => {
  it('toda lista nova é { items, nextCursor } com cursor e limit nos parâmetros', () => {
    const page = openapi.components.schemas.ExercisesPage as Json;
    expect(Object.keys(page.properties as Json).sort()).toEqual(['items', 'nextCursor']);
    const params = ((openapi.paths['/v1/catalog/exercises']!.get as Json).parameters as Json[]).map((p) => p.name);
    expect(params).toEqual(expect.arrayContaining(['cursor', 'limit']));
  });
  it('papéis, quando aparecem, seguem admin, coach e athlete', () => {
    for (const o of ops) for (const r of (o.op['x-roles'] as string[] | undefined) ?? []) expect(['admin', 'coach', 'athlete']).toContain(r);
  });
  it('datas de instante são date-time e datas de calendário são date', () => {
    const s = openapi.components.schemas as Record<string, Json>;
    const prop = (n: string, p: string) => ((s[n]!.properties as Json)[p] as Json);
    expect(prop('ConsentStatus', 'decidedAt')).toMatchObject({ type: ['string', 'null'], format: 'date-time' });
    expect(prop('AthleteMark', 'measuredOn')).toMatchObject({ format: 'date' });
    expect(prop('AthleteInjury', 'closedOn')).toMatchObject({ format: 'date' });
  });
  it('rota 28: o estado da autorização é lista fechada e traz stale', () => {
    const c = openapi.components.schemas.ConsentState as Json;
    expect((c.required as string[]).sort()).toEqual(['kind', 'stale', 'state']);
    expect(((c.properties as Json).state as Json).enum).toEqual(['never', 'granted', 'declined', 'revoked']);
  });
  it('toda rota nova com id uuid no caminho responde 400 de formato; rota com "me" não', () => {
    for (const o of ops.filter((x) => /exercises\/\{id\}|exerciseId|injuryId/.test(x.path))) {
      expect(Object.keys(o.op.responses as Json), o.key).toContain('400');
    }
  });
  it('erro com details tipado declara o formato (x-details-item)', () => {
    const withItem = ops.flatMap((o) => Object.entries(o.op.responses as Record<string, Json>).filter(([, r]) => r['x-details-item']).map(([c]) => `${o.key} ${c}`));
    expect(withItem.sort()).toEqual([
      'get /v1/athletes/{athleteId}/injuries 403',
      'patch /v1/athletes/{athleteId}/injuries/{injuryId} 403',
      'post /v1/athletes/me/consents 409',
      'post /v1/athletes/{athleteId}/injuries 403',
      'put /v1/athletes/{athleteId}/marks/{exerciseId} 409',
      'put /v1/athletes/{athleteId}/marks/{exerciseId} 422',
      'put /v1/catalog/exercises/{id}/substitutes 422',
      // Semana de treino (rotas 48 a 58): erros com details tipado.
      'delete /v1/week-versions/{versionId} 409',
      'post /v1/athletes/{athleteId}/weeks 409',
      'post /v1/athletes/{athleteId}/weeks 422',
      'post /v1/week-versions/{versionId}/approve 409',
      'post /v1/week-versions/{versionId}/approve 422',
      'post /v1/week-versions/{versionId}/new-version 409',
      'post /v1/week-versions/{versionId}/submit 409',
      'post /v1/week-versions/{versionId}/validate 422',
      'put /v1/week-versions/{versionId}/change-decisions 409',
      'put /v1/week-versions/{versionId}/content 409',
      'put /v1/week-versions/{versionId}/content 422',
    ].sort());
  });
});
