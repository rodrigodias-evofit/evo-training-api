/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Migração 031 (aprovada pelo dono em 18/12/2026): o texto livre de saúde fica cifrado no banco. Lesão, dor, nota da sessão e descrição da refeição
// entram pela API; nenhum SELECT direto acha a frase; a API devolve o texto a quem pode ver; o valor copiado para outra linha não abre.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { openHealth } from '../support/health-text.js';
import { grantConsent } from '../support/seed-full.js';
import { buildTrainingWorld, newAthlete, one, op, painData, publishedWeekFor, sessionData, type TrainingWorld } from '../training/harness.js';

const MARK = 'sentinela-c1f0';
const S = { injury: `lesao-${MARK}`, session: `sessao-${MARK}`, pain: `dor-${MARK}`, meal: `refeicao-${MARK}` };

let w: TrainingWorld;
let a: { id: string; token: string };
const ids = { session: randomUUID(), pain: randomUUID(), meal: randomUUID(), injury: '' };

beforeAll(async () => {
  w = await buildTrainingWorld('healthenc');
  a = await newAthlete(w, w.A, { health: true });
  await grantConsent(w.admin, w.A.tenantId, a.id, 'health_diary');
  const v = await publishedWeekFor(w, a.id);
  expect(await one(w, op('session', sessionData(w.A, { weekVersionId: v.versionId, note: S.session }), { id: ids.session }), a.token)).toMatchObject({ result: 'applied' });
  expect(await one(w, op('pain_alert', painData(w.A, ids.session, { note: S.pain }), { id: ids.pain }), a.token)).toMatchObject({ result: 'applied' });
  const meal = { eatenAt: '2026-11-05T12:00:00.000Z', kind: 'lunch', description: S.meal, kcal: 500, proteinG: null, carbsG: null, fatG: null, photoId: null };
  expect(await one(w, op('meal', meal, { id: ids.meal }), a.token)).toMatchObject({ result: 'applied' });
  const inj = await api<any>(w.app, 'POST', `/v1/athletes/${a.id}/injuries`, { token: w.A.tokens.coach, body: { region: 'knee', note: S.injury, startedOn: '2026-11-01' } });
  expect(inj.status, inj.text).toBe(201);
  ids.injury = inj.body.id;
});
afterAll(async () => { await w?.close(); });

const publicTables = async (): Promise<string[]> =>
  (await w.admin.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")).rows.map((r) => r.table_name);

describe('texto de saúde cifrado no banco', () => {
  it('nenhuma linha de nenhuma tabela contém a frase; as quatro linhas guardam o valor cifrado', async () => {
    const hits: string[] = [];
    for (const t of await publicTables()) {
      const n = Number((await w.admin.query(`SELECT count(*) AS n FROM public."${t}" x WHERE x::text LIKE $1`, [`%${MARK}%`])).rows[0].n);
      if (n > 0) hits.push(`${t}: ${n}`);
    }
    // Colunas bytea aparecem em hexadecimal no texto da linha: aqui a busca é pelos bytes da frase.
    const bytea = (await w.admin.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'bytea' ORDER BY 1, 2")).rows;
    expect(bytea.map((r) => `${r.table_name}.${r.column_name}`)).toEqual(expect.arrayContaining(['injuries.note_enc', 'meals.description_enc', 'pain_alerts.note_enc']));
    for (const { table_name, column_name } of bytea) {
      const n = Number((await w.admin.query(`SELECT count(*) AS n FROM public."${table_name}" WHERE position(convert_to($1, 'UTF8') in "${column_name}") > 0`, [MARK])).rows[0].n);
      if (n > 0) hits.push(`${table_name}.${column_name}: ${n}`);
    }
    expect(hits).toEqual([]);
    const enc = async (sql: string, id: string) => (await w.admin.query(sql, [id])).rows[0].v as Buffer;
    expect(openHealth('injuries', w.A.tenantId, ids.injury, await enc('SELECT note_enc AS v FROM injuries WHERE id = $1', ids.injury))).toBe(S.injury);
    expect(openHealth('workout_sessions', w.A.tenantId, ids.session, await enc('SELECT note_enc AS v FROM workout_sessions WHERE id = $1', ids.session))).toBe(S.session);
    expect(openHealth('pain_alerts', w.A.tenantId, ids.pain, await enc('SELECT note_enc AS v FROM pain_alerts WHERE id = $1', ids.pain))).toBe(S.pain);
    expect(openHealth('meals', w.A.tenantId, ids.meal, await enc('SELECT description_enc AS v FROM meals WHERE id = $1', ids.meal))).toBe(S.meal);
  });

  it('a API devolve o texto certo a quem pode ver: treinador vinculado (lesão, alerta de dor) e o próprio aluno (sessão, refeição)', async () => {
    const inj = await api<any>(w.app, 'GET', `/v1/athletes/${a.id}/injuries`, { token: w.A.tokens.coach });
    expect(inj.status).toBe(200);
    expect(inj.body.injuries.find((i: any) => i.id === ids.injury).note).toBe(S.injury);
    const ses = await api<any>(w.app, 'GET', `/v1/sessions/${ids.session}`, { token: a.token });
    expect([ses.status, ses.body.note]).toEqual([200, S.session]);
    const pains = await api<any>(w.app, 'GET', '/v1/pain-alerts', { token: w.A.tokens.coach });
    expect(pains.status).toBe(200);
    expect(JSON.stringify(pains.body)).toContain(S.pain);
    const meals = await api<any>(w.app, 'GET', `/v1/athletes/${a.id}/meals?mealId=${ids.meal}`, { token: a.token });
    expect(meals.status).toBe(200);
    expect(meals.body.items.find((m: any) => m.id === ids.meal).description).toBe(S.meal);
  });

  it('o treinador da outra equipe não vê nada do aluno da equipe A', async () => {
    const r = await api<any>(w.app, 'GET', `/v1/athletes/${a.id}/injuries`, { token: w.B.tokens.coach });
    expect(r.status).toBe(404);
    expect(r.text).not.toContain(MARK);
  });

  it('valor copiado para outra lesão do mesmo aluno não abre: a leitura falha fechada (500) sem mostrar o texto; desfazer a cópia volta ao normal', async () => {
    const other = await api<any>(w.app, 'POST', `/v1/athletes/${a.id}/injuries`, { token: w.A.tokens.coach, body: { region: 'hip', note: 'outra nota', startedOn: '2026-11-02' } });
    expect(other.status).toBe(201);
    const original = (await w.admin.query('SELECT note_enc FROM injuries WHERE id = $1', [other.body.id])).rows[0].note_enc as Buffer;
    await w.admin.query('UPDATE injuries SET note_enc = (SELECT note_enc FROM injuries WHERE id = $1) WHERE id = $2', [ids.injury, other.body.id]);
    const r = await api<any>(w.app, 'GET', `/v1/athletes/${a.id}/injuries`, { token: w.A.tokens.coach });
    expect(r.status).toBe(500);
    expect(r.text).not.toContain(MARK);
    await w.admin.query('UPDATE injuries SET note_enc = $1 WHERE id = $2', [original, other.body.id]);
    expect((await api<any>(w.app, 'GET', `/v1/athletes/${a.id}/injuries`, { token: w.A.tokens.coach })).status).toBe(200);
  });

  it('valor de uma equipe copiado para a linha de outra equipe não abre (o dado associado leva a equipe e o id)', async () => {
    const enc = (await w.admin.query('SELECT note_enc FROM pain_alerts WHERE id = $1', [ids.pain])).rows[0].note_enc as Buffer;
    expect(() => openHealth('pain_alerts', w.B.tenantId, w.B.ids.painAlertId!, enc)).toThrow();
    expect(() => openHealth('pain_alerts', w.B.tenantId, ids.pain, enc)).toThrow();
    expect(() => openHealth('workout_sessions', w.A.tenantId, ids.pain, enc)).toThrow();
    expect(openHealth('pain_alerts', w.A.tenantId, ids.pain, enc)).toBe(S.pain);
  });
});
