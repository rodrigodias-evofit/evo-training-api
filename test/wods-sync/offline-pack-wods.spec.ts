/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-022, critérios 15 e 16: a seção `wods` do pacote sem internet (rota 63) e a lista do aluno (rota 83).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { athleteWodsResponseSchema } from '../../src/modules/wods/api/athlete-wod.dto.js';
import { api } from '../support/app.js';
import { newAthlete, type Person } from '../wods/support.js';
import { buildWorld, mkWod, one, op, timeData, wodPublishedDaysAgo, type World } from './support.js';

let w: World;
let me: Person;
let mate: Person;
const ids: Record<string, string> = {};
const coach = () => w.A.tokens.coach;
const pack = (token: string, headers: Record<string, string> = {}) => api<any>(w.app, 'GET', '/v1/athletes/me/offline-pack', { token, headers });
const list = (token: string, query = '') => w.get(`/v1/athletes/me/wods${query}`, token);

beforeAll(async () => {
  w = await buildWorld('wodpack');
  me = await newAthlete(w.admin, w.A, 'Aluno Exemplo Pacote');
  mate = await newAthlete(w.admin, w.A, 'Aluno Exemplo Colega');
  const mine = (await w.send('POST', '/v1/cohorts', coach(), { name: 'Turma Minha', athleteIds: [me.id, mate.id] })).body.id;
  const theirs = (await w.send('POST', '/v1/cohorts', coach(), { name: 'Turma Deles', athleteIds: [mate.id] })).body.id;
  ids.open = await mkWod(w, { over: { title: 'Equipe inteira' } });
  ids.mine = await mkWod(w, { over: { title: 'Da minha turma', cohortId: mine } });
  ids.theirs = await mkWod(w, { over: { title: 'De outra turma', cohortId: theirs } });
  ids.draft = await mkWod(w, { publish: false, over: { title: 'Rascunho' } });
  ids.d13 = await wodPublishedDaysAgo(w, 13, { title: 'Há 13 dias' });
  ids.d15 = await wodPublishedDaysAgo(w, 15, { title: 'Há 15 dias' });
  ids.d59 = await wodPublishedDaysAgo(w, 59, { title: 'Há 59 dias' });
});
afterAll(async () => { await w?.close(); });

describe('critério 15: pacote sem internet', () => {
  it('traz wods com os publicados nos últimos 14 dias visíveis ao aluno; as chaves que existiam continuam', async () => {
    const r = await pack(me.token);
    expect(r.status).toBe(200);
    for (const k of ['schemaVersion', 'generatedAt', 'team', 'athlete', 'profile', 'consents', 'weeks', 'exercises', 'recentSessions']) expect(r.body, k).toHaveProperty(k);
    const got = (r.body.wods as any[]).map((x) => x.id);
    expect(got).toEqual([ids.mine, ids.open, ids.d13]); // do mais novo para o mais antigo
    for (const hidden of [ids.draft, ids.theirs, ids.d15, ids.d59, w.B.ids.wodId]) expect(got).not.toContain(hidden);
    expect(athleteWodsResponseSchema.safeParse({ items: r.body.wods }).success).toBe(true);
    expect(r.body.wods[0]).not.toHaveProperty('authorId');
    expect(r.body.wods[0]).not.toHaveProperty('cohortId');
  });

  it('o ETag muda ao publicar um WOD novo, e If-None-Match com o ETag antigo devolve o pacote novo', async () => {
    const first = await pack(me.token);
    const etag = first.headers.get('etag')!;
    expect((await pack(me.token, { 'if-none-match': etag })).status).toBe(304);
    const fresh = await mkWod(w, { over: { title: 'Publicado agora' } });
    const second = await pack(me.token, { 'if-none-match': etag });
    expect(second.status).toBe(200);
    expect(second.headers.get('etag')).not.toBe(etag);
    expect((second.body.wods as any[])[0].id).toBe(fresh);
  });

  it('o ETag muda quando o resultado do aluno muda, e myResult traz a linha ativa dele', async () => {
    const etag = (await pack(me.token)).headers.get('etag')!;
    const o = op(timeData(ids.open, { timeMs: 512_000 }));
    expect((await one(w, o, me.token)).result).toBe('applied');
    const r = await pack(me.token, { 'if-none-match': etag });
    expect(r.status).toBe(200);
    const item = (r.body.wods as any[]).find((x) => x.id === ids.open);
    expect(item.myResult).toEqual({ id: o.id, scale: 'rx', resultKind: 'time', timeMs: 512000, rounds: null, extraReps: null, loadKg: null, performedAt: '2026-11-02T10:00:00.000Z', rev: 1 });
    expect(item.allowedResultKinds).toEqual(['time']);
    expect(item.pdf).toEqual({ status: 'pending' });
  });
});

describe('critério 16: rota 83', () => {
  it('a mesma lista do pacote, com sinceDays padrão 14', async () => {
    const [l, p] = [await list(me.token), await pack(me.token)];
    expect(l.status).toBe(200);
    expect(l.body.items).toEqual(p.body.wods);
    expect(athleteWodsResponseSchema.safeParse(l.body).success).toBe(true);
  });

  it('sinceDays de 1 a 60 muda a janela; 0 e 61 respondem 400', async () => {
    const at = async (n: number) => ((await list(me.token, `?sinceDays=${n}`)).body.items as any[]).map((x) => x.id);
    expect(await at(1)).not.toContain(ids.d13);
    expect(await at(20)).toEqual(expect.arrayContaining([ids.d13, ids.d15]));
    expect(await at(20)).not.toContain(ids.d59);
    expect(await at(60)).toContain(ids.d59);
    for (const bad of ['0', '61', 'abc']) {
      const r = await list(me.token, `?sinceDays=${bad}`);
      expect(r.status, bad).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('myResult traz só a linha ativa do próprio aluno', async () => {
    const wod = await mkWod(w);
    const theirs = op(timeData(wod, { timeMs: 444_000 }));
    expect((await one(w, theirs, mate.token)).result).toBe('applied');
    const mineOnly = ((await list(me.token)).body.items as any[]).find((x) => x.id === wod);
    expect(mineOnly.myResult).toBeNull();
    const own = op(timeData(wod, { timeMs: 455_000 }));
    expect((await one(w, own, me.token)).result).toBe('applied');
    expect(((await list(me.token)).body.items as any[]).find((x) => x.id === wod).myResult).toMatchObject({ id: own.id, timeMs: 455000 });
    expect((await one(w, op(null, { id: own.id, rev: 2, deleted: true }), me.token)).result).toBe('applied');
    expect(((await list(me.token)).body.items as any[]).find((x) => x.id === wod).myResult).toBeNull(); // apagado não é ativo
  });

  it('aluno de outra equipe não vê nada da equipe A; o treinador recebe 403', async () => {
    const b = ((await list(w.B.tokens.athlete)).body.items as any[]).map((x) => x.id);
    expect(b).toEqual([w.B.ids.wodId]);
    expect((await list(coach())).status).toBe(403);
    expect((await list(w.A.tokens.admin)).status).toBe(403);
  });
});
