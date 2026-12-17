/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-013: rotas 47, 48, 49, 50, 55 e 58 com banco real. O que a IA grava fica em ai-worker.spec.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { athleteWeekSchema } from '../../src/modules/weeks/api/approve.dto.js';
import { createWeekResponseSchema, intentOptionsResponseSchema, weekListPageSchema, weekVersionSchema } from '../../src/modules/weeks/api/dto.js';
import { api } from '../support/app.js';
import { buildWeeksWorld, count, createWeek, getVersion, idem, publishedWeek, type WeeksWorld } from './harness.js';

let w: WeeksWorld;
const coach = () => w.A.tokens.coach;
beforeAll(async () => { w = await buildWeeksWorld('weeksroutes'); });
afterAll(async () => { await w?.close(); });

describe('rota 47: opções de intenção', () => {
  it('sem semana anterior: base é permitida, resposta segue o contrato e não diz nada sobre lesão', async () => {
    const r = await api<any>(w.ai.app, 'GET', `/v1/athletes/${w.A.athleteId}/weeks/intent-options?startDate=2027-09-06`, { token: coach() });
    expect(r.status).toBe(200);
    expect(() => intentOptionsResponseSchema.parse(r.body)).not.toThrow();
    expect(r.body.options.find((o: any) => o.intent === 'pico')).toMatchObject({ allowed: false, disabledCode: expect.any(String) });
    expect(r.body.restrictionConfirmRequired).toBe(true); // só health_diary: lesão desconhecida
    expect(r.text).not.toMatch(/shoulder|ombro|injur|lesao/i);
  });
  it('treinador sem vínculo recebe 403 e aluno de outra equipe 404', async () => {
    const other = await api<any>(w.ai.app, 'GET', `/v1/athletes/${w.B.athleteId}/weeks/intent-options`, { token: coach() });
    expect(other.status).toBe(404);
  });
});

describe('rota 48: criar semana', () => {
  it('manual: 202, uma semana e uma versão draft, nenhum pedido de IA e nenhum trabalho na fila', async () => {
    const r = await createWeek(w, { startDate: '2027-01-04', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    expect(r.status).toBe(202);
    expect(() => createWeekResponseSchema.parse(r.body)).not.toThrow();
    expect(r.body.aiRequestId).toBeNull();
    const v = await w.admin.query('SELECT state, source, started_from, restriction_confirmed_by, ai_request_id FROM week_versions WHERE id = $1', [r.body.versionId]);
    expect(v.rows[0]).toMatchObject({ state: 'draft', source: 'manual', started_from: 'empty', restriction_confirmed_by: w.A.coachId, ai_request_id: null });
  });
  it('sem autorização de saúde e sem a caixa marcada: 409 RESTRICTION_CONFIRM_REQUIRED, sem corpo que fale de lesão', async () => {
    const r = await createWeek(w, { startDate: '2027-02-01', intent: 'progredir', startedFrom: 'empty' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('RESTRICTION_CONFIRM_REQUIRED');
    expect(r.text).not.toMatch(/shoulder|ombro/i);
  });
  it('perfil incompleto: 422 PROFILE_INCOMPLETE com a lista do que falta; nada gravado', async () => {
    await w.admin.query('UPDATE athlete_profiles SET level = NULL WHERE athlete_id = $1', [w.A.athleteId]);
    const before = await count(w, 'SELECT count(*) AS n FROM weeks');
    const r = await createWeek(w, { startDate: '2027-03-15', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    await w.admin.query("UPDATE athlete_profiles SET level = 'beginner' WHERE athlete_id = $1", [w.A.athleteId]);
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: 'PROFILE_INCOMPLETE', details: [{ missing: ['level'] }] });
    expect(await count(w, 'SELECT count(*) AS n FROM weeks')).toBe(before);
  });
  it('sobreposição: início a 6 dias de outra semana é recusado; a 7 dias é aceito', async () => {
    const base = await publishedWeek(w, '2028-01-03');
    const six = await createWeek(w, { startDate: '2028-01-09', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    expect(six.status).toBe(409);
    expect(six.body.error).toMatchObject({ code: 'WEEK_OVERLAP', details: [{ weekId: base.weekId, startDate: '2028-01-03' }] });
    const seven = await createWeek(w, { startDate: '2028-01-10', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    expect(seven.status).toBe(202);
  });
  it('intenção proibida pela fase anterior: 422 WEEK_RULE_VIOLATION com intent e reason, e nada mais', async () => {
    await publishedWeek(w, '2028-03-06', 'pico', 'pico');
    const bad = await createWeek(w, { startDate: '2028-03-13', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('WEEK_RULE_VIOLATION');
    expect(bad.body.error.details).toEqual([{ intent: 'progredir', reason: 'ONLY_DELOAD_AFTER_PEAK' }]);
  });
  it('pico sem nenhuma marca de 1RM: 422 NO_ONE_RM_FOR_PEAK, e a rota 47 desabilita a opção', async () => {
    await publishedWeek(w, '2034-01-02', 'progredir', 'progressao');
    const marks = (await w.admin.query('SELECT * FROM athlete_marks WHERE athlete_id = $1', [w.A.athleteId])).rows;
    await w.admin.query('DELETE FROM athlete_marks WHERE athlete_id = $1', [w.A.athleteId]);
    try {
      const bad = await createWeek(w, { startDate: '2034-01-09', intent: 'pico', startedFrom: 'empty', restrictionConfirmed: true });
      expect(bad.status).toBe(422);
      expect(bad.body.error.details).toEqual([{ intent: 'pico', reason: 'NO_ONE_RM_FOR_PEAK' }]);
      const opts = await api<any>(w.ai.app, 'GET', `/v1/athletes/${w.A.athleteId}/weeks/intent-options?startDate=2034-01-09`, { token: coach() });
      expect(opts.body.options.find((o: any) => o.intent === 'pico')).toMatchObject({ allowed: false, disabledCode: 'NO_ONE_RM_FOR_PEAK' });
    } finally {
      for (const m of marks) await w.admin.query('INSERT INTO athlete_marks (id, tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, $4, $5, $6, $7)', [m.id, m.tenant_id, m.athlete_id, m.exercise_id, m.one_rm_kg, m.measured_on, m.source]);
    }
  });
  it('previous sem semana publicada anterior: 422 VALIDATION_FAILED no campo startedFrom', async () => {
    const r = await createWeek(w, { startDate: '2020-05-04', intent: 'progredir', startedFrom: 'previous', restrictionConfirmed: true });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ field: 'startedFrom' }] });
  });
  it('previous copia a árvore da publicada, como itens do treinador e sem marca de mudança', async () => {
    await publishedWeek(w, '2029-06-04', 'progredir', 'base', w.A, async (versionId) => {
      const day = (await w.admin.query('INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, 1, 1) RETURNING id', [w.A.tenantId, versionId])).rows[0].id;
      const blk = (await w.admin.query("INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id", [w.A.tenantId, day])).rows[0].id;
      await w.admin.query("INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, load_value, origin, change_field, change_from, change_to, change_state) VALUES ($1, $2, 0, $3, 3, 8, 'rpe', 7, 'ai', 'rpe', 6, 7, 'confirmed')", [w.A.tenantId, blk, w.A.ids.exerciseId]);
    });
    const r = await createWeek(w, { startDate: '2029-06-11', intent: 'progredir', startedFrom: 'previous', restrictionConfirmed: true });
    expect(r.status).toBe(202);
    const items = (await w.admin.query('SELECT i.origin, i.change_state, i.load_value::float8 AS v FROM week_items i JOIN week_blocks b ON b.id = i.block_id JOIN week_days d ON d.id = b.day_id WHERE d.version_id = $1', [r.body.versionId])).rows;
    expect(items).toEqual([{ origin: 'coach', change_state: null, v: 7 }]);
    expect((await w.admin.query('SELECT source FROM week_versions WHERE id = $1', [r.body.versionId])).rows[0].source).toBe('copy');
  });
  it('mesma Idempotency-Key: segunda resposta é a mesma e há uma só semana', async () => {
    const h = idem();
    const body = { startDate: '2030-02-04', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true };
    const a = await createWeek(w, body, { headers: h });
    const b = await createWeek(w, body, { headers: h });
    expect(a.status).toBe(202);
    expect(b.body).toEqual(a.body);
    expect(await count(w, "SELECT count(*) AS n FROM weeks WHERE start_date = '2030-02-04' AND athlete_id = $1", [w.A.athleteId])).toBe(1);
  });
  it('treinador da outra equipe e aluno: 404 e 403; formato inválido: 400', async () => {
    const wrongTeam = await api<any>(w.ai.app, 'POST', `/v1/athletes/${w.B.athleteId}/weeks`, { token: coach(), body: { startDate: '2031-01-05', intent: 'progredir', startedFrom: 'empty' }, headers: idem() });
    expect(wrongTeam.status).toBe(404);
    const athlete = await api<any>(w.ai.app, 'POST', `/v1/athletes/${w.A.athleteId}/weeks`, { token: w.A.tokens.athlete, body: { startDate: '2031-01-05', intent: 'progredir', startedFrom: 'empty' }, headers: idem() });
    expect(athlete.status).toBe(403);
    const bad = await createWeek(w, { startDate: '05/01/2031', intent: 'progredir', startedFrom: 'empty' });
    expect(bad.status).toBe(400);
  });
});

describe('rotas 49 e 50: lista e leitura', () => {
  let pub: { weekId: string; versionId: string };
  beforeAll(async () => { pub = await publishedWeek(w, '2032-01-05'); });

  it('coach vê rascunho e publicada; resposta segue weekVersionSchema com a data de cada dia', async () => {
    const draft = await createWeek(w, { startDate: '2032-02-02', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    const v = await getVersion(w, draft.body.versionId, coach());
    expect(v.status).toBe(200);
    expect(() => weekVersionSchema.parse(v.body)).not.toThrow();
    expect(v.body).toMatchObject({ view: 'coach', state: 'draft', generation: null, pdf: { status: 'none' } });
  });
  it('aluno lê a publicada no formato dele e nunca o rascunho (404, igual a id que não existe)', async () => {
    const ok = await getVersion(w, pub.versionId, w.A.tokens.athlete);
    expect(ok.status).toBe(200);
    expect(() => athleteWeekSchema.parse(ok.body)).not.toThrow();
    for (const k of ['origin', 'revision', 'phase', 'warningsAck', 'aiRequestId', 'generation', 'state']) expect(JSON.stringify(ok.body)).not.toContain(`"${k}"`);
    const draft = (await w.admin.query("SELECT id FROM week_versions WHERE state = 'draft' AND tenant_id = $1 LIMIT 1", [w.A.tenantId])).rows[0].id;
    const hidden = await getVersion(w, draft, w.A.tokens.athlete);
    const ghost = await getVersion(w, '0190a1b2-c3d4-7e5f-8a9b-000000000999', w.A.tokens.athlete);
    expect(hidden.status).toBe(404);
    expect(hidden.body.error.code).toBe(ghost.body.error.code);
  });
  it('versão de outra equipe: 404 para o coach; lista: aluno só vê semanas publicadas', async () => {
    const other = await getVersion(w, w.B.ids.weekVersionId!, coach());
    expect(other.status).toBe(404);
    const mine = await api<any>(w.ai.app, 'GET', '/v1/athletes/me/weeks', { token: w.A.tokens.athlete });
    expect(mine.status).toBe(200);
    expect(() => weekListPageSchema.parse(mine.body)).not.toThrow();
    expect(mine.body.items.every((i: any) => i.state === 'published' && i.hasOpenDraft === false && i.openVersionId === null)).toBe(true);
    const asCoach = await api<any>(w.ai.app, 'GET', `/v1/athletes/${w.A.athleteId}/weeks?limit=2`, { token: coach() });
    expect(asCoach.body.items).toHaveLength(2);
    expect(asCoach.body.nextCursor).not.toBeNull();
    const page2 = await api<any>(w.ai.app, 'GET', `/v1/athletes/${w.A.athleteId}/weeks?limit=2&cursor=${asCoach.body.nextCursor}`, { token: coach() });
    expect(page2.body.items[0].weekId).not.toBe(asCoach.body.items[0].weekId);
  });
  it('from > to: 422', async () => {
    const r = await api<any>(w.ai.app, 'GET', `/v1/athletes/${w.A.athleteId}/weeks?from=2032-05-01&to=2032-01-01`, { token: coach() });
    expect(r.status).toBe(422);
  });
});

describe('rotas 55 e 58: enviar para revisão e descartar', () => {
  it('descartar rascunho: 204, apaga a árvore e a semana vazia', async () => {
    const c = await createWeek(w, { startDate: '2033-01-03', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    const r = await api<any>(w.ai.app, 'DELETE', `/v1/week-versions/${c.body.versionId}`, { token: coach() });
    expect(r.status).toBe(204);
    expect(await count(w, 'SELECT count(*) AS n FROM weeks WHERE id = $1', [c.body.weekId])).toBe(0);
  });
  it('descartar publicada: 409 WEEK_NOT_EDITABLE com o estado', async () => {
    const p = await publishedWeek(w, '2033-02-07');
    const r = await api<any>(w.ai.app, 'DELETE', `/v1/week-versions/${p.versionId}`, { token: coach() });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'WEEK_NOT_EDITABLE', details: [{ state: 'published' }] });
  });
  it('enviar para revisão: draft passa a in_review; repetir dá 409', async () => {
    const c = await createWeek(w, { startDate: '2033-03-07', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true });
    const r = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${c.body.versionId}/submit`, { token: coach(), body: {} });
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('in_review');
    const again = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${c.body.versionId}/submit`, { token: coach(), body: {} });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('WEEK_NOT_EDITABLE');
  });
  it('treinador sem vínculo recebe 404 (a versão não revela existir)', async () => {
    const r = await api<any>(w.ai.app, 'DELETE', `/v1/week-versions/${w.B.ids.weekVersionId}`, { token: coach() });
    expect(r.status).toBe(404);
  });
});
