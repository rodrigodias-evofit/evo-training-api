/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-014, critério 11: as rotas 51 a 54 são do treinador com vínculo ativo. Sem vínculo, de outra equipe ou versão que não existe: 404 igual.
// Aluno e administrador (sem o papel de treinador): 403. Sem token: 401.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../../support/app.js';
import { addExercise, bodyBlock, bodyDay, bodyItem, buildWeeksWorld, itemRows, newCase, seedTree, versionRow, type Case, type WeeksWorld } from './world.js';

let w: WeeksWorld;
let ex: string;
let own: Case;
let unlinked: Case;
let item: string;
beforeAll(async () => {
  w = await buildWeeksWorld('rvperm');
  ex = await addExercise(w);
  own = await newCase(w);
  [item] = (await seedTree(w, own.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex, loadKind: 'rpe', loadValue: 8, origin: 'ai', change: { field: 'rpe', from: 7, to: 8, state: 'pending' } }] }] }])) as [string];
  // aluno da equipe A sem vínculo com nenhum treinador
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo Sem Vinculo', 'x', true, '1990-01-01')`, [id, w.A.tenantId, `${id}@exemplo.test`]);
  unlinked = await newCase(w, { athleteId: id });
});
afterAll(async () => { await w?.close(); });

const days = () => ({ days: [bodyDay(1, [bodyBlock('strength', [bodyItem(ex)])])] });
const routes = (versionId: string): Array<[string, string, string, unknown, Record<string, string>]> => [
  ['51', 'PUT', `/v1/week-versions/${versionId}/content`, days(), { 'if-match': '1' }],
  ['52', 'POST', `/v1/week-versions/${versionId}/validate`, days(), {}],
  ['53', 'GET', `/v1/week-versions/${versionId}/diff`, undefined, {}],
  ['54', 'PUT', `/v1/week-versions/${versionId}/change-decisions`, { decisions: [{ itemId: item, decision: 'revert' }] }, {}],
];
const call = (r: [string, string, string, unknown, Record<string, string>], token?: string) => api<any>(w.ai.app, r[1], r[2], { token, body: r[3], headers: r[4] });
const unchanged = async () => {
  expect((await versionRow(w, own.versionId)).revision).toBe(1);
  expect((await itemRows(w, own.versionId)).map((i) => [i.change_state, i.load_value])).toEqual([['pending', 8]]);
};

describe.each(['51', '52', '53', '54'])('rota %s', (n) => {
  const route = (versionId: string) => routes(versionId).find((r) => r[0] === n)!;
  it('treinador vinculado: 200 (controle positivo)', async () => {
    const own2 = await newCase(w);
    const [i2] = await seedTree(w, own2.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex, loadKind: 'rpe', loadValue: 8, origin: 'ai', change: { field: 'rpe', from: 7, to: 8, state: 'pending' } }] }] }]);
    const r = routes(own2.versionId).find((x) => x[0] === n)!;
    if (n === '54') r[3] = { decisions: [{ itemId: i2, decision: 'revert' }] };
    if (n === '51') r[3] = { days: [bodyDay(1, [bodyBlock('strength', [bodyItem(ex)])])] };
    expect((await call(r, w.A.tokens.coach)).status).toBe(200);
  });
  it('outro treinador da equipe, sem vínculo, e treinador-administrador sem vínculo: 404 e nada muda', async () => {
    for (const token of [w.A.ids.otherCoachToken!, w.A.ids.adminCoachToken!]) {
      const r = await call(route(own.versionId), token);
      expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
    }
    await unchanged();
  });
  it('treinador da equipe A com aluno que não tem vínculo ativo: 404', async () => {
    const r = await call(route(unlinked.versionId), w.A.tokens.coach);
    expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
  });
  it('treinador de outra equipe: 404, igual ao de uma versão que não existe', async () => {
    const other = await call(route(own.versionId), w.B.tokens.coach);
    const ghost = await call(route(randomUUID()), w.A.tokens.coach);
    expect([other.status, ghost.status]).toEqual([404, 404]);
    const noId = (e: Record<string, unknown>) => ({ ...e, requestId: undefined });
    expect(noId(other.body.error)).toEqual(noId(ghost.body.error)); // corpo igual: o id da versão não revela se ela existe
    await unchanged();
  });
  it('aluno (dono da semana) e administrador: 403; sem token: 401', async () => {
    expect((await call(route(own.versionId), w.A.tokens.athlete)).status).toBe(403);
    expect((await call(route(own.versionId), w.A.tokens.admin)).status).toBe(403);
    expect((await call(route(own.versionId), w.B.tokens.admin)).status).toBe(403);
    expect((await call(route(own.versionId))).status).toBe(401);
    await unchanged();
  });
  it('versionId que não é UUID: 400', async () => {
    const r = route('nao-e-uuid');
    expect((await call(r, w.A.tokens.coach)).status).toBe(400);
  });
});

describe('o vínculo vem antes de qualquer dado do catálogo', () => {
  it('rota 52 com exercício de outra equipe, por treinador sem vínculo: 404 (e não 422, que revelaria o catálogo)', async () => {
    const foreign = await addExercise(w, { team: w.B });
    const body = { days: [bodyDay(1, [bodyBlock('strength', [bodyItem(foreign)])])] };
    const r = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${own.versionId}/validate`, { token: w.A.ids.otherCoachToken!, body });
    expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
  });
});
