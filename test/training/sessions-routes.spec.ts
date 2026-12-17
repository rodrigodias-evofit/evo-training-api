/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 14: rotas 65 e 66. O treinador vinculado e o próprio aluno leem; qualquer outro recebe 404.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sessionDetailSchema, sessionPageSchema } from '../../src/modules/training/api/sessions.dto.js';
import { api } from '../support/app.js';
import { buildTrainingWorld, freeLimiter, newAthlete, one, op, publishedWeekFor, sessionData, setData, sync, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
let me: { id: string; token: string };
let other: { id: string; token: string };
let ids: string[];
let version: { versionId: string; itemId: string };
beforeAll(async () => {
  w = await buildTrainingWorld('sessroutes');
  me = await newAthlete(w);
  other = await newAthlete(w);
  version = await publishedWeekFor(w, me.id);
  ids = [];
  for (let d = 1; d <= 5; d++) {
    const id = randomUUID();
    ids.push(id);
    freeLimiter(w);
    const r = await sync(w, [
      op('session', sessionData(w.A, { weekVersionId: version.versionId, startedAt: `2026-11-0${d}T10:00:00.000Z`, finishedAt: `2026-11-0${d}T11:00:00.000Z`, effortRpe: 6.5, note: `anotação ${d}` }), { id }),
      op('set', setData(w.A, id, { weekItemId: version.itemId, setNo: 1, done: true }), {}),
      op('set', setData(w.A, id, { weekItemId: version.itemId, setNo: 2, done: d % 2 === 0 }), {}),
    ], me.token);
    expect(r.body.results.map((x: any) => x.result)).toEqual(['applied', 'applied', 'applied']);
  }
});
afterAll(async () => { await w?.close(); });

const listAs = (token: string, athlete: string, q = '') => api<any>(w.app, 'GET', `/v1/athletes/${athlete}/sessions${q}`, { token });
const strip = (b: any) => ({ ...b.error, requestId: '' });

describe('rota 65: lista', () => {
  it('o aluno lê as próprias (por me e pelo id), o treinador vinculado também; mais recente primeiro; sem nota; setsDone conta só done', async () => {
    for (const [token, athlete] of [[me.token, 'me'], [me.token, me.id], [w.A.tokens.coach, me.id]] as const) {
      const r = await listAs(token, athlete);
      expect(r.status).toBe(200);
      expect(() => sessionPageSchema.parse(r.body)).not.toThrow();
      expect(r.body.items.map((i: any) => i.id)).toEqual([...ids].reverse());
      expect(r.body.items.map((i: any) => i.setsDone)).toEqual([1, 2, 1, 2, 1]);
      expect(r.text).not.toContain('anotação');
      expect(r.body.items[0]).toMatchObject({ dayIndex: 1, effortRpe: 6.5, madeOnSupersededVersion: false, weekVersionId: version.versionId });
    }
  });

  it('outro aluno, treinador sem vínculo, treinador de outra equipe, aluno inexistente: 404 com o mesmo corpo; administrador e anônimo: 403 e 401', async () => {
    const ghost = await listAs(me.token, randomUUID());
    const cases = [
      await listAs(other.token, me.id), await listAs(w.A.ids.otherCoachToken!, me.id), await listAs(w.A.ids.adminCoachToken!, me.id),
      await listAs(w.B.tokens.coach, me.id), await listAs(w.B.tokens.athlete, me.id), await listAs(w.A.tokens.coach, 'me'), await listAs(w.A.tokens.coach, 'xyz'), ghost,
    ];
    expect(cases.map((c) => c.status)).toEqual(Array(cases.length).fill(404));
    for (const c of cases) expect(strip(c.body)).toEqual(strip(ghost.body));
    expect((await listAs(w.A.tokens.admin, me.id)).status).toBe(403);
    expect((await listAs('', me.id)).status).toBe(401);
  });

  it('filtros from e to (dia no fuso da equipe), paginação por cursor, from depois de to dá 422, formato errado dá 400', async () => {
    const r = await listAs(me.token, 'me', '?from=2026-11-02&to=2026-11-04');
    expect(r.body.items.map((i: any) => i.id)).toEqual([ids[3], ids[2], ids[1]]);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const p: any = await listAs(me.token, 'me', `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...p.body.items.map((x: any) => x.id));
      cursor = p.body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual([...ids].reverse());
    const one2 = await listAs(me.token, 'me', '?limit=5');
    expect(one2.body.nextCursor).toBeNull();
    const bad = [await listAs(me.token, 'me', '?from=02/11/2026'), await listAs(me.token, 'me', '?cursor=lixo'), await listAs(me.token, 'me', '?limit=0')];
    expect(bad.map((b) => b.status)).toEqual([400, 400, 400]);
    expect((await listAs(me.token, 'me', '?from=2026-11-05&to=2026-11-01')).status).toBe(422);
  });

  it('o dia de startedAt é o do fuso da equipe: 01:00 UTC ainda é o dia anterior em São Paulo', async () => {
    const id = randomUUID();
    await one(w, op('session', sessionData(w.A, { weekVersionId: version.versionId, startedAt: '2026-10-20T01:00:00.000Z' }), { id }), me.token);
    expect((await listAs(me.token, 'me', '?from=2026-10-19&to=2026-10-19')).body.items.map((i: any) => i.id)).toEqual([id]);
    expect((await listAs(me.token, 'me', '?from=2026-10-20&to=2026-10-20')).body.items).toEqual([]);
  });
});

describe('rota 66: detalhe', () => {
  it('o aluno dono e o treinador vinculado leem; a nota e as séries (por setNo, com o nome do exercício) vêm no detalhe', async () => {
    for (const token of [me.token, w.A.tokens.coach]) {
      const r = await api<any>(w.app, 'GET', `/v1/sessions/${ids[1]}`, { token });
      expect(r.status).toBe(200);
      expect(() => sessionDetailSchema.parse(r.body)).not.toThrow();
      expect(r.body).toMatchObject({ id: ids[1], athleteId: me.id, note: 'anotação 2', madeOnSupersededVersion: false, dayIndex: 1 });
      expect(r.body.sets.map((s: any) => [s.setNo, s.done, s.exerciseName])).toEqual([[1, true, 'Agachamento Exemplo A'], [2, true, 'Agachamento Exemplo A']]);
    }
  });

  it('outro aluno, treinador sem vínculo, outra equipe e sessão inexistente: 404 com o mesmo corpo; id ruim dá 400', async () => {
    const ghost = await api<any>(w.app, 'GET', `/v1/sessions/${randomUUID()}`, { token: me.token });
    const cases = [
      await api<any>(w.app, 'GET', `/v1/sessions/${ids[0]}`, { token: other.token }),
      await api<any>(w.app, 'GET', `/v1/sessions/${ids[0]}`, { token: w.A.ids.otherCoachToken! }),
      await api<any>(w.app, 'GET', `/v1/sessions/${ids[0]}`, { token: w.B.tokens.coach }),
      await api<any>(w.app, 'GET', `/v1/sessions/${ids[0]}`, { token: w.B.tokens.athlete }),
      await api<any>(w.app, 'GET', `/v1/sessions/${w.B.ids.workoutSessionId}`, { token: me.token }),
      ghost,
    ];
    expect(cases.map((c) => c.status)).toEqual(Array(cases.length).fill(404));
    for (const c of cases) expect(strip(c.body)).toEqual(strip(ghost.body));
    expect((await api<any>(w.app, 'GET', '/v1/sessions/xyz', { token: me.token })).status).toBe(400);
    expect((await api<any>(w.app, 'GET', `/v1/sessions/${ids[0]}`, { token: w.A.tokens.admin })).status).toBe(403);
  });

  it('o administrador da equipe não lê a lista da rota 65: só treinador e aluno entram', async () => {
    expect((await api<any>(w.app, 'GET', `/v1/athletes/${me.id}/sessions`, { token: w.A.tokens.admin })).status).toBe(403);
  });
});
