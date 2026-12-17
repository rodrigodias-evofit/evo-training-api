// HIST-ET-015, critério 12: treinador sem vínculo e treinador de outra equipe recebem 404 nas rotas 56 e 57; o papel sozinho não basta.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWeeksWorld, publishedWeek, type WeeksWorld } from '../harness.js';
import { approve, draftWeek, freeExercises, newVersion, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approveperm');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

describe('rota 56', () => {
  it('treinador da mesma equipe sem vínculo, administrador-treinador sem vínculo e treinador de outra equipe: 404 e a versão não muda', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-09-03', items: [{ exerciseId: ex[0]! }] });
    for (const [nome, token] of [['sem vínculo', w.A.ids.otherCoachToken!], ['admin-treinador', w.A.ids.adminCoachToken!], ['outra equipe', w.B.tokens.coach]] as const) {
      const r = await approve(w, versionId, undefined, { token });
      expect(r.status, nome).toBe(404);
      expect(r.body.error.code, nome).toBe('NOT_FOUND');
    }
    expect((await stateOf(w, versionId)).state).toBe('draft');
    // o corpo do 404 é o mesmo de uma versão que não existe
    const ghost = await approve(w, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
    const semVinculo = await approve(w, versionId, undefined, { token: w.A.ids.otherCoachToken! });
    expect({ ...semVinculo.body.error, requestId: null }).toEqual({ ...ghost.body.error, requestId: null });
  });
  it('aluno e administrador: 403', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-10-01', items: [{ exerciseId: ex[0]! }] });
    expect((await approve(w, versionId, undefined, { token: w.A.tokens.athlete })).status).toBe(403);
    expect((await approve(w, versionId, undefined, { token: w.A.tokens.admin })).status).toBe(403);
  });
});

describe('rota 57', () => {
  it('sem vínculo e outra equipe: 404; nenhuma versão é criada', async () => {
    const pub = await publishedWeek(w, '2029-11-05');
    for (const token of [w.A.ids.otherCoachToken!, w.A.ids.adminCoachToken!, w.B.tokens.coach]) {
      const r = await newVersion(w, pub.versionId, token);
      expect(r.status).toBe(404);
    }
    expect((await w.admin.query('SELECT count(*)::int AS n FROM week_versions WHERE week_id = $1', [pub.weekId])).rows[0].n).toBe(1);
    expect((await newVersion(w, pub.versionId, w.A.tokens.athlete)).status).toBe(403);
  });
});
