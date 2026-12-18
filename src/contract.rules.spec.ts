// Regras transversais dos contratos das histórias 009, 010 e 011 (rotas 28 a 46 e 104). Desde a etapa 2 da 011 nenhuma rota responde 501.
import type { Type } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AccessModule } from './modules/access/index.js';
import { ConsentController } from './modules/access/api/consent.controller.js';
import { AthletesModule } from './modules/athletes/index.js';
import { InjuriesController } from './modules/athletes/api/injuries.controller.js';
import { MarksController } from './modules/athletes/api/marks.controller.js';
import { PreferencesController } from './modules/athletes/api/preferences.controller.js';
import { ProfileController } from './modules/athletes/api/profile.controller.js';
import { openapi, type Json } from './testing/contract-compare.js';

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

describe('os controladores da ficha estão registrados', () => {
  it('os módulos registram os controladores', () => {
    const registered = [AccessModule, AthletesModule].flatMap((m) => (Reflect.getMetadata('controllers', m) ?? []) as Type<unknown>[]);
    for (const C of [ConsentController, ProfileController, MarksController, InjuriesController, PreferencesController]) expect(registered).toContain(C);
  });
});

describe('dado de saúde nunca se mistura com dado comum', () => {
  const healthKeys = ops.filter((o) => o.op['x-health']);
  const painKeys = ['get /v1/pain-alerts', 'post /v1/pain-alerts/{alertId}/seen']; // rotas 67 e 68 (HIST-ET-018): só o treinador, só alerta de dor
  // Sprint 5 (HIST-ET-023 e 024): refeição, foto e análise de refeição. Cada rota leva as autorizações que a história manda (L-25 e L-47).
  const s5Health: Record<string, string[]> = {
    'get /v1/athletes/{athleteId}/meals': ['health', 'health_diary'],
    'get /v1/athletes/{athleteId}/meals/summary': ['health', 'health_diary'],
    'post /v1/athletes/me/meals/{mealId}/analysis': ['meal_ai', 'health_diary'],
    'post /v1/athletes/me/meals/{mealId}/analysis/confirm': ['meal_ai', 'health_diary'],
    'post /v1/athletes/me/photos': ['health_diary', 'album'], // album desde o contrato do sprint 6 (HIST-ET-026)
    'get /v1/photos/{photoId}/link': ['health_diary', 'album'],
    'get /v1/photos/{photoId}/content': ['health_diary', 'album'],
    // Sprint 6 (HIST-ET-025 e 026): medidas e álbum. A 95 (apagar o álbum) e a 96 (gordura desligada) não levam marca.
    'get /v1/athletes/{athleteId}/measurements': ['health', 'health_diary'],
    'get /v1/athletes/{athleteId}/album': ['album', 'album_coach'],
    'get /v1/athletes/me/album/compare': ['album'],
  };
  const injuryHealthKeys = healthKeys.filter((o) => !painKeys.includes(o.key) && !(o.key in s5Health));
  it('só as rotas de lesão (33, 34, 35) e de alerta de dor (67, 68) levam a marca x-health health; as dos sprints 5 e 6 levam as suas', () => {
    expect(healthKeys.map((o) => o.key).sort()).toEqual([
      'get /v1/athletes/{athleteId}/injuries', 'get /v1/pain-alerts', 'patch /v1/athletes/{athleteId}/injuries/{injuryId}', 'post /v1/athletes/{athleteId}/injuries',
      'post /v1/pain-alerts/{alertId}/seen', ...Object.keys(s5Health),
    ].sort());
    for (const o of healthKeys) expect(o.op['x-health'], o.key).toEqual(s5Health[o.key] ?? ['health']);
  });
  it('rotas de saúde dos sprints 5 e 6: nenhum administrador, e o 403 responde CONSENT_REQUIRED com kinds em details', () => {
    for (const o of healthKeys.filter((x) => x.key in s5Health)) {
      expect((o.op['x-roles'] as string[] | undefined) ?? [], o.key).not.toContain('admin');
      const r403 = (o.op.responses as Json)['403'] as Json;
      expect(String(r403.description), o.key).toContain('CONSENT_REQUIRED');
      expect(r403['x-details-item'], o.key).toMatchObject({ required: ['kinds'] });
    }
  });
  it('rota de lesão não admite administrador e responde CONSENT_REQUIRED', () => {
    for (const o of injuryHealthKeys) {
      expect((o.op['x-roles'] as string[]).sort(), o.key).toEqual(['athlete', 'coach']);
      expect(String((o.op.responses as Json)['403'] && ((o.op.responses as Json)['403'] as Json).description), o.key).toContain('CONSENT_REQUIRED');
      expect(((o.op.responses as Json)['403'] as Json)['x-details-item'], o.key).toMatchObject({ required: ['kinds'] });
    }
  });
  it('rotas de alerta de dor: só o treinador; a lista omite em silêncio e a marcação responde CONSENT_REQUIRED', () => {
    for (const k of painKeys) expect(healthKeys.find((o) => o.key === k)!.op['x-roles'], k).toEqual(['coach']);
    const list = healthKeys.find((o) => o.key === 'get /v1/pain-alerts')!.op.responses as Json;
    expect(Object.keys(list).filter((c) => /^4/.test(c)).sort(), 'a lista não tem erro de autorização: aluno sem (a) fica fora').toEqual(['400', '401', '403', '429']);
    expect(String((list['403'] as Json).description)).not.toContain('CONSENT_REQUIRED');
    const seen = healthKeys.find((o) => o.key === 'post /v1/pain-alerts/{alertId}/seen')!.op.responses as Json;
    expect(String((seen['403'] as Json).description)).toContain('CONSENT_REQUIRED');
    expect((seen['403'] as Json)['x-details-item']).toMatchObject({ required: ['kinds'] });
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
      'post /v1/wods 422',
      'post /v1/wods/{wodId}/publish 422',
      'put /v1/athletes/{athleteId}/marks/{exerciseId} 409',
      'put /v1/athletes/{athleteId}/marks/{exerciseId} 422',
      'put /v1/catalog/exercises/{id}/substitutes 422',
      'put /v1/wods/{wodId} 422',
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
      // PDF da semana (rotas 59 e 60) e treino do aluno (rotas 64 e 68): erros com details tipado.
      'get /v1/week-versions/{versionId}/pdf 409',
      'post /v1/week-versions/{versionId}/pdf 409',
      'post /v1/sync/batch 413',
      'post /v1/pain-alerts/{alertId}/seen 403',
      // Sprint 5: PDF do WOD (rota 81) e as rotas de saúde de refeição e foto (84 a 90), com a autorização que falta em details.
      'get /v1/wods/{wodId}/pdf 409',
      'get /v1/athletes/{athleteId}/meals 403',
      'get /v1/athletes/{athleteId}/meals/summary 403',
      'post /v1/athletes/me/meals/{mealId}/analysis 403',
      'post /v1/athletes/me/meals/{mealId}/analysis/confirm 403',
      'post /v1/athletes/me/photos 403',
      'get /v1/photos/{photoId}/link 403',
      'get /v1/photos/{photoId}/content 403',
      // Sprint 6: medidas (rota 92) e álbum (rotas 93 e 94), com a autorização que falta em details.
      'get /v1/athletes/{athleteId}/measurements 403',
      'get /v1/athletes/{athleteId}/album 403',
      'get /v1/athletes/me/album/compare 403',
      // Auditoria final: teto de fotos (rota 88) com a finalidade e o teto em details.
      'post /v1/athletes/me/photos 409',
    ].sort());
  });
});
