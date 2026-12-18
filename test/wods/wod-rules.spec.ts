/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critérios 1 a 4, 11 e 16: regras do WOD (trio, dupla, limite de página, exercício visível), conversão e tabela de rotas.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RUN_EQUIVALENTS } from '../../src/method/index.js';
import { api } from '../support/app.js';
import { movement, newAthlete, noParams, setup, wodBody, type Env } from './support.js';

let env: Env;
let freeId: string; // exercício da equipe A sem equipamento
let bikeId: string; // exercício da equipe A que exige bike
const coach = () => env.A.tokens.coach;
const post = (body: unknown) => env.send('POST', '/v1/wods', coach(), body);
const wodCount = async () => (await env.admin.query('SELECT count(*)::int AS n FROM wods WHERE tenant_id = $1', [env.A.tenantId])).rows[0].n as number;
const violations = (r: { body: any }) => r.body.error.details;

beforeAll(async () => {
  env = await setup('wodrules');
  freeId = env.A.ids.exerciseFreeId!;
  const bike = await env.send('POST', '/v1/catalog/exercises', coach(), {
    namePt: 'Bike Exemplo', patternCode: 'bike', kind: 'cardio', stressRegions: ['knee'], equipment: ['bike'],
  });
  expect(bike.status).toBe(201);
  bikeId = bike.body.id;
});
afterAll(async () => { await env?.close(); });

describe('trio (critério 1)', () => {
  it('20 repetições: 422 WOD_RULE_VIOLATION com R11 no campo, e nada é gravado', async () => {
    const before = await wodCount();
    const r = await post(wodBody([movement(freeId, { reps: 20 })], { modality: 'trio' }));
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('WOD_RULE_VIOLATION');
    expect(violations(r)).toEqual([{ rule: 'R11', path: 'blocks.0.movements.0.reps' }]);
    expect(await wodCount()).toBe(before);
  });
  it('21 repetições: 201 e rodapé "7 por atleta"', async () => {
    const r = await post(wodBody([movement(freeId, { reps: 21 })], { modality: 'trio' }));
    expect(r.status).toBe(201);
    expect(r.body.footerSplit).toBe('7 por atleta');
    expect(r.body.state).toBe('draft');
  });
  it('repetições diferentes por movimento: um rodapé por movimento, com o nome', async () => {
    const r = await post(wodBody([movement(freeId, { reps: 21 }), movement(env.A.ids.exerciseId!, { reps: 9 })], { modality: 'trio' }));
    expect(r.status).toBe(201);
    expect(r.body.footerSplit).toBe('Livre Exemplo A: 7 por atleta · Agachamento Exemplo A: 3 por atleta');
  });
  it('a regra vale também na troca da estrutura (PUT), não só na publicação', async () => {
    const made = await post(wodBody([movement(freeId, { reps: 21 })], { modality: 'trio' }));
    const put = await env.send('PUT', `/v1/wods/${made.body.id}`, coach(), wodBody([movement(freeId, { reps: 20 })], { modality: 'trio' }));
    expect(put.status).toBe(422);
    expect(violations(put)).toEqual([{ rule: 'R11', path: 'blocks.0.movements.0.reps' }]);
  });
});

describe('dupla e solo (critério 2)', () => {
  it('dupla sem pairSplit: 422 FORMAT', async () => {
    const r = await post(wodBody([movement(freeId)], { modality: 'pair', pairSplit: null }));
    expect(r.status).toBe(422);
    expect(violations(r)).toEqual([{ rule: 'FORMAT', path: 'pairSplit' }]);
  });
  it('dupla alternada e livre: rodapé de cada uma', async () => {
    const a = await post(wodBody([movement(freeId)], { modality: 'pair', pairSplit: 'alternate' }));
    const f = await post(wodBody([movement(freeId)], { modality: 'pair', pairSplit: 'free' }));
    expect([a.status, a.body.footerSplit]).toEqual([201, 'Dupla: revezam']);
    expect([f.status, f.body.footerSplit]).toEqual([201, 'Dupla: divisão livre']);
  });
  it('solo com pairSplit preenchido: 422 FORMAT', async () => {
    const r = await post(wodBody([movement(freeId)], { modality: 'solo', pairSplit: 'free' }));
    expect(r.status).toBe(422);
    expect(violations(r)).toEqual([{ rule: 'FORMAT', path: 'pairSplit' }]);
  });
  it('formato sem o parâmetro que exige (AMRAP sem minutos) e fora da faixa: 422 FORMAT no campo', async () => {
    const miss = await post(wodBody([movement(freeId)], { format: 'amrap' }));
    expect(violations(miss)).toEqual([{ rule: 'FORMAT', path: 'formatParams.minutes' }]);
    const high = await post(wodBody([movement(freeId)], { format: 'amrap', formatParams: { ...noParams, minutes: 91 } }));
    expect(violations(high)).toEqual([{ rule: 'FORMAT', path: 'formatParams.minutes' }]);
    const ok = await post(wodBody([movement(freeId)], { format: 'amrap', formatParams: { ...noParams, minutes: 12 } }));
    expect(ok.status).toBe(201);
  });
  it('formato desconhecido e movimento sem medida: 400 (formato do corpo)', async () => {
    expect((await post(wodBody([movement(freeId)], { format: 'rounds_for_time' }))).status).toBe(400);
    expect((await post(wodBody([movement(freeId, { reps: null })]))).status).toBe(400);
  });
});

describe('limite de página e exercício visível (critério 3)', () => {
  const many = (n: number) => {
    const blocks: any[] = [];
    for (let left = n; left > 0; left -= 6) blocks.push({ title: null, description: null, movements: Array.from({ length: Math.min(6, left) }, () => movement(freeId)) });
    return { ...wodBody([]), blocks };
  };
  it('13 movimentos passam; 14 dão R07', async () => {
    expect((await post(many(13))).status).toBe(201);
    const r = await post(many(14));
    expect(r.status).toBe(422);
    expect(violations(r)).toEqual([{ rule: 'R07', path: 'blocks' }]);
  });
  it('exercício arquivado dá R10, na versão Rx e na escalada', async () => {
    const e = await env.send('POST', '/v1/catalog/exercises', coach(), { namePt: 'Arquivado Exemplo', patternCode: 'core', kind: 'accessory', stressRegions: ['hip'], equipment: [] });
    expect((await env.send('DELETE', `/v1/catalog/exercises/${e.body.id}`, coach())).status).toBe(204);
    const rx = await post(wodBody([movement(e.body.id)]));
    expect(violations(rx)).toEqual([{ rule: 'R10', path: 'blocks.0.movements.0.exerciseId' }]);
    const scaled = await post(wodBody([movement(freeId, { scaledExerciseId: e.body.id })]));
    expect(violations(scaled)).toEqual([{ rule: 'R10', path: 'blocks.0.movements.0.scaledExerciseId' }]);
  });
  it('exercício de outra equipe dá R10 (e nada revela que ele existe)', async () => {
    const r = await post(wodBody([movement(env.B.ids.exerciseId!)]));
    const ghost = await post(wodBody([movement(randomUUID())]));
    expect(violations(r)).toEqual([{ rule: 'R10', path: 'blocks.0.movements.0.exerciseId' }]);
    expect(r.body).toEqual({ error: { ...ghost.body.error, requestId: r.body.error.requestId } });
  });
  it('as violações vêm todas juntas, na ordem R07, R10/R11 por movimento e FORMAT', async () => {
    const r = await post(wodBody([movement(randomUUID(), { reps: 20 })], { modality: 'trio', pairSplit: 'free' }));
    expect(violations(r)).toEqual([
      { rule: 'R10', path: 'blocks.0.movements.0.exerciseId' },
      { rule: 'R11', path: 'blocks.0.movements.0.reps' },
      { rule: 'FORMAT', path: 'pairSplit' },
    ]);
  });
});

describe('conversão por equipamento ausente (critério 4)', () => {
  it('2 de 3 alunos sem bike: athletesMissing 2, texto da tabela do motor e nenhum nome no corpo', async () => {
    const names = ['Aluno Conversão Um', 'Aluno Conversão Dois', 'Aluno Conversão Três'];
    const people = [];
    for (const n of names) people.push(await newAthlete(env.admin, env.A, n));
    const cohort = await env.send('POST', '/v1/cohorts', coach(), { name: 'Turma da Conversão', athleteIds: people.map((p) => p.id) });
    expect(cohort.status).toBe(201);
    env.equipment.owned.set(people[2]!.id, new Set(['bike']));
    const made = await post(wodBody([movement(bikeId, { reps: null, calories: 20 })], { cohortId: cohort.body.id }));
    expect(made.status).toBe(201);

    const r = await env.get(`/v1/wods/${made.body.id}`, coach());
    expect(r.status).toBe(200);
    const [runM] = Object.entries(RUN_EQUIVALENTS).find(([, v]) => v.bikeCal.includes(20))!;
    expect(r.body.conversions).toEqual([
      { blockPosition: 1, movementPosition: 1, exerciseId: bikeId, missingEquipment: 'bike', athletesMissing: 2, conversion: `Corrida de ${runM} m` },
    ]);
    const text = JSON.stringify(r.body);
    for (const n of names) expect(text).not.toContain(n);
    for (const p of people) expect(text).not.toContain(p.id);
  });
  it('calorias sem linha na tabela: conversion nulo; quem tem o equipamento não conta; sem turma vale todos os alunos ativos', async () => {
    const made = await post(wodBody([movement(bikeId, { reps: null, calories: 25 })]));
    const r = await env.get(`/v1/wods/${made.body.id}`, coach());
    expect(r.body.conversions).toHaveLength(1);
    expect(r.body.conversions[0]).toMatchObject({ missingEquipment: 'bike', conversion: null });
    const active = (await env.admin.query(`SELECT count(*)::int AS n FROM users WHERE tenant_id = $1 AND is_athlete AND status = 'active'`, [env.A.tenantId])).rows[0].n;
    expect(r.body.conversions[0].athletesMissing).toBe(active - 1); // um aluno tem bike (definido no teste anterior)
  });
  it('exercício sem equipamento não gera sugestão', async () => {
    const made = await post(wodBody([movement(freeId)]));
    expect((await env.get(`/v1/wods/${made.body.id}`, coach())).body.conversions).toEqual([]);
  });
});

describe('sem login e aluno (critérios 11 e 16)', () => {
  const GHOST = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
  const body = () => wodBody([movement(freeId)]);
  const routes: Array<[number, string, string, () => unknown]> = [
    [69, 'GET', '/v1/cohorts', () => undefined],
    [70, 'POST', '/v1/cohorts', () => ({ name: 'Turma X', athleteIds: [] })],
    [71, 'PATCH', `/v1/cohorts/${GHOST}`, () => ({ name: 'Y' })],
    [72, 'PUT', `/v1/cohorts/${GHOST}/members`, () => ({ athleteIds: [] })],
    [73, 'DELETE', `/v1/cohorts/${GHOST}`, () => undefined],
    [74, 'GET', '/v1/wods', () => undefined],
    [75, 'POST', '/v1/wods', body],
    [76, 'GET', `/v1/wods/${GHOST}`, () => undefined],
    [77, 'PUT', `/v1/wods/${GHOST}`, body],
    [78, 'POST', `/v1/wods/${GHOST}/publish`, () => ({})],
    [79, 'POST', `/v1/wods/${GHOST}/duplicate`, () => undefined],
  ];
  it.each(routes)('rota %i sem token responde 401', async (_n, method, path, mk) => {
    const r = await api<any>(env.app, method, path, { body: mk(), headers: { 'idempotency-key': randomUUID() } });
    expect([r.status, r.body.error.code]).toEqual([401, 'AUTH_REQUIRED']);
  });
  it.each(routes)('rota %i com token de aluno responde 403 FORBIDDEN, com o mesmo corpo de id inexistente', async (_n, method, path, mk) => {
    const r = await api<any>(env.app, method, path, { token: env.A.tokens.athlete, body: mk(), headers: { 'idempotency-key': randomUUID() } });
    expect([r.status, r.body.error.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('a recusa do aluno deixa linha authz.denied na auditoria; a repetição na mesma janela não grava outra', async () => {
    const count = async () =>
      (await env.admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND action = 'authz.denied' AND meta->>'route' = '/v1/wods' AND meta->>'method' = 'GET'`, [env.A.tenantId])).rows[0].n as number;
    expect((await env.get('/v1/wods', env.A.tokens.athlete)).status).toBe(403);
    const after = await count();
    expect(after).toBeGreaterThan(0); // a rota 74 já foi recusada acima: a linha é dessa janela
    expect((await env.get('/v1/wods', env.A.tokens.athlete)).status).toBe(403);
    expect(await count()).toBe(after);
  });
  it('o administrador (sem papel de treinador) lê a rota 69 e recebe 403 nas demais de turma e de WOD', async () => {
    expect((await env.get('/v1/cohorts', env.A.tokens.admin)).status).toBe(200);
    expect((await env.get('/v1/wods', env.A.tokens.admin)).status).toBe(403);
    expect((await env.send('POST', '/v1/wods', env.A.tokens.admin, body())).status).toBe(403);
  });
});
