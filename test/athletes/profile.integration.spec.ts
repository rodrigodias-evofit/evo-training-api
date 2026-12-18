/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-011, critérios 3, 4 e 11: ficha (rotas 29 e 30), autorização por papel e vínculo, quadro (rota 36).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProfileService } from '../../src/modules/athletes/index.js';
import { AccessGate } from '../../src/modules/access/index.js';
import { api } from '../support/app.js';
import { sealHealth } from '../support/health-text.js';
import { actorOf, asActor, inTx } from '../consent/gate-helpers.js';
import { createConsentWorld, type ConsentWorld } from '../consent/world.js';
import { rows, student } from './support.js';

let w: ConsentWorld;
beforeAll(async () => {
  w = await createConsentWorld('athprofile', 16);
});
afterAll(async () => {
  await w?.close();
});

const PATH = (id: string) => `/v1/athletes/${id}/profile`;
const put = (id: string, body: unknown, token = w.coachToken) => api<any>(w.app, 'PUT', PATH(id), { token, body });
const get = (id: string, token = w.coachToken) => api<any>(w.app, 'GET', PATH(id), { token });
const FULL = { goal: 'strength', level: 'intermediate', daysPerWeek: 4, minutesPerSession: 60, equipment: [] as string[] };

describe('critério 3: ficha', () => {
  it('aluno sem linha recebe os quatro campos nulos, incompleta, e só peso do corpo', async () => {
    const s = await student(w);
    const r = await get(s.id);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      athleteId: s.id, goal: null, level: null, daysPerWeek: null, minutesPerSession: null, showOnBoard: false, equipment: [],
      complete: false, missing: ['goal', 'level', 'daysPerWeek', 'minutesPerSession'], bodyweightOnly: true,
    });
  });

  it('três campos e minutesPerSession nulo: falta só minutesPerSession; com os quatro, completa', async () => {
    const s = await student(w);
    const r = await put(s.id, { ...FULL, minutesPerSession: null });
    expect([r.status, r.body.missing, r.body.complete]).toEqual([200, ['minutesPerSession'], false]);
    const done = await put(s.id, FULL);
    expect([done.status, done.body.missing, done.body.complete, done.body.goal, done.body.level, done.body.daysPerWeek, done.body.minutesPerSession]).toEqual([200, [], true, 'strength', 'intermediate', 4, 60]);
    expect((await get(s.id)).body).toEqual(done.body);
    // o PUT troca tudo: nulos voltam a faltar
    const cleared = await put(s.id, { goal: null, level: 'beginner', daysPerWeek: null, minutesPerSession: null, equipment: [] });
    expect(cleared.body.missing).toEqual(['goal', 'daysPerWeek', 'minutesPerSession']);
  });

  it('o corpo precisa de todas as chaves e dos valores dentro dos limites (formato errado dá 400; veja o desvio L-89)', async () => {
    const s = await student(w);
    for (const bad of [{ ...FULL, daysPerWeek: 8 }, { ...FULL, daysPerWeek: 0 }, { ...FULL, minutesPerSession: 19 }, { ...FULL, minutesPerSession: 181 }, { ...FULL, goal: 'forca' }, { goal: null, level: null, daysPerWeek: null, minutesPerSession: null }]) {
      const r = await put(s.id, bad);
      expect([r.status, r.body.error.code], JSON.stringify(bad)).toEqual([400, 'VALIDATION_FAILED']);
    }
    for (const ok of [{ ...FULL, daysPerWeek: 1, minutesPerSession: 20 }, { ...FULL, daysPerWeek: 7, minutesPerSession: 180 }]) expect((await put(s.id, ok)).status).toBe(200);
    expect((await rows(w, 'SELECT days_per_week FROM athlete_profiles WHERE athlete_id = $1', [s.id]))[0].days_per_week).toBe(7);
  });

  it('o PUT não altera show_on_board', async () => {
    const s = await student(w);
    expect((await api<any>(w.app, 'PUT', '/v1/athletes/me/preferences', { token: s.token, body: { showOnBoard: true } })).status).toBe(204);
    await put(s.id, FULL);
    expect((await get(s.id)).body.showOnBoard).toBe(true);
    expect((await rows(w, 'SELECT show_on_board, updated_by FROM athlete_profiles WHERE athlete_id = $1', [s.id]))[0]).toEqual({ show_on_board: true, updated_by: w.A.coachId });
  });
});

describe('critério 4: papel e vínculo', () => {
  it('o aluno lê a própria ficha por `me` e pelo id', async () => {
    const s = await student(w);
    expect((await get('me', s.token)).body.athleteId).toBe(s.id);
    expect((await get(s.id, s.token)).status).toBe(200);
  });
  it('o aluno escrevendo a ficha (própria ou de outro) recebe 403 e nada é gravado', async () => {
    const s = await student(w);
    const other = await student(w);
    for (const id of [s.id, 'me', other.id]) expect((await put(id, FULL, s.token)).status).toBe(403);
    expect(await rows(w, 'SELECT 1 FROM athlete_profiles WHERE athlete_id = ANY($1)', [[s.id, other.id]])).toHaveLength(0);
  });
  it('o aluno não lê a ficha de outro aluno', async () => {
    const a = await student(w);
    const b = await student(w);
    expect((await get(b.id, a.token)).status).toBe(403);
  });
  it('o treinador vinculado lê e escreve; o treinador sem vínculo recebe 403 nas duas', async () => {
    const s = await student(w);
    expect((await put(s.id, FULL)).status).toBe(200);
    const other = w.A.ids.otherCoachToken!;
    expect((await get(s.id, other)).status).toBe(403);
    expect((await put(s.id, { ...FULL, goal: 'general' }, other)).status).toBe(403);
    expect((await get(s.id)).body.goal).toBe('strength'); // a escrita negada não gravou
  });
  it('o administrador lê (200) e não escreve (403); o administrador que também é treinador sem vínculo também não escreve', async () => {
    const s = await student(w);
    expect((await get(s.id, w.A.tokens.admin)).status).toBe(200);
    expect((await put(s.id, FULL, w.A.tokens.admin)).status).toBe(403);
    expect((await get(s.id, w.A.ids.adminCoachToken!)).status).toBe(200);
    expect((await put(s.id, FULL, w.A.ids.adminCoachToken!)).status).toBe(403);
    expect(await rows(w, 'SELECT 1 FROM athlete_profiles WHERE athlete_id = $1', [s.id])).toHaveLength(0);
  });
  it('aluno, treinador e administrador de outra equipe recebem 404', async () => {
    const s = await student(w);
    for (const token of [w.B.tokens.athlete, w.B.tokens.coach, w.B.tokens.admin]) {
      expect((await get(s.id, token)).status).toBe(404);
    }
    expect((await put(s.id, FULL, w.B.tokens.coach)).status).toBe(404);
    expect(await rows(w, 'SELECT 1 FROM athlete_profiles WHERE athlete_id = $1', [s.id])).toHaveLength(0);
  });
  it('id que não é UUID responde 404', async () => {
    expect((await get('nao-e-uuid')).status).toBe(404);
  });
  it('a ficha nunca traz lesão nem sinal de lesão, com ou sem a autorização health', async () => {
    const s = await student(w);
    const injuryId = randomUUID();
    await w.admin.query(`INSERT INTO injuries (id, tenant_id, athlete_id, region, note_enc, status, started_on, recorded_by) VALUES ($1, $2, $3, 'knee', $4, 'active', '2027-01-05', $5)`, [
      injuryId, w.A.tenantId, s.id, sealHealth('injuries', w.A.tenantId, injuryId, 'NOTA-SECRETA'), w.A.coachId,
    ]);
    const sem = await get(s.id);
    await s.decide('health', 'granted');
    const com = await get(s.id);
    expect(sem.body).toEqual(com.body);
    expect(Object.keys(com.body).sort()).toEqual(['athleteId', 'bodyweightOnly', 'complete', 'daysPerWeek', 'equipment', 'goal', 'level', 'minutesPerSession', 'missing', 'showOnBoard']);
    expect(com.text).not.toContain('NOTA-SECRETA');
  });
});

describe('critério 11: quadro (rota 36)', () => {
  const pref = (token: string, body: unknown) => api<any>(w.app, 'PUT', '/v1/athletes/me/preferences', { token, body });
  it('sem linha de perfil o padrão é false; o PUT cria a linha com campos nulos e show_on_board verdadeiro', async () => {
    const s = await student(w);
    expect((await get(s.id)).body.showOnBoard).toBe(false);
    expect(await rows(w, 'SELECT 1 FROM athlete_profiles WHERE athlete_id = $1', [s.id])).toHaveLength(0);
    const r = await pref(s.token, { showOnBoard: true });
    expect([r.status, r.text]).toEqual([204, '']);
    expect((await rows(w, 'SELECT goal, level, days_per_week, minutes_per_session, show_on_board FROM athlete_profiles WHERE athlete_id = $1', [s.id]))[0]).toEqual({
      goal: null, level: null, days_per_week: null, minutes_per_session: null, show_on_board: true,
    });
    expect((await get(s.id)).body.showOnBoard).toBe(true);
    await pref(s.token, { showOnBoard: false });
    expect((await get(s.id)).body.showOnBoard).toBe(false);
    expect(await rows(w, 'SELECT 1 FROM athlete_profiles WHERE athlete_id = $1', [s.id])).toHaveLength(1);
  });
  it('treinador e administrador recebem 403; showOnBoard que não é booleano é recusado e nada muda', async () => {
    const s = await student(w);
    for (const token of [w.coachToken, w.A.tokens.admin, w.A.ids.adminCoachToken!]) expect((await pref(token, { showOnBoard: true })).status).toBe(403);
    for (const bad of ['sim', 1, null, {}]) {
      const r = await pref(s.token, { showOnBoard: bad });
      expect([r.status, r.body.error.code]).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(await rows(w, 'SELECT 1 FROM athlete_profiles WHERE athlete_id = $1', [s.id])).toHaveLength(0);
  });
});

describe('portas para as histórias seguintes', () => {
  it('showOnBoardAmong devolve só os alunos da equipe que escolheram aparecer; completeness e equipmentCodes pedem a concessão', async () => {
    const on = await student(w);
    const off = await student(w);
    await api(w.app, 'PUT', '/v1/athletes/me/preferences', { token: on.token, body: { showOnBoard: true } });
    await api(w.app, 'PUT', '/v1/athletes/me/preferences', { token: off.token, body: { showOnBoard: false } });
    await put(on.id, { ...FULL, equipment: ['barbell', 'band'] });
    const svc = w.app.get(ProfileService);
    const me = actorOf(w.A.coachId, { coach: true });
    const run = <T>(fn: () => Promise<T>) => asActor(w, w.A.tenantId, me, () => inTx(w, fn));
    const ids = [on.id, off.id, w.B.athleteId];
    expect([...(await run(() => svc.showOnBoardAmong(ids)))]).toEqual([on.id]);
    const out = await run(async () => {
      const grant = await w.app.get(AccessGate).forAthlete(me, on.id, { link: true }, 'athlete.profile');
      return { eq: await svc.equipmentCodes(grant), c: await svc.completeness(grant) };
    });
    expect(out).toEqual({ eq: ['band', 'barbell'], c: { complete: true, missing: [], bodyweightOnly: false } });
  });
});
