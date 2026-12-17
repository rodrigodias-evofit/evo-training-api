/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-011, critérios 5 e 6: marcas de 1RM (rotas 31 e 32) e as funções que o motor usa.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessGate } from '../../src/modules/access/index.js';
import { MarksService } from '../../src/modules/athletes/index.js';
import { api } from '../support/app.js';
import { actorOf, asActor, inTx } from '../consent/gate-helpers.js';
import { createConsentWorld, type ConsentWorld } from '../consent/world.js';
import { errBody, newExercise, rows, student } from './support.js';

let w: ConsentWorld;
let strength: string;
beforeAll(async () => {
  w = await createConsentWorld('athmarks', 16);
  strength = await newExercise(w, { name: 'Agachamento Marca' });
});
afterAll(async () => {
  await w?.close();
});

const body = (kg: number, o: Record<string, unknown> = {}) => ({ oneRmKg: kg, measuredOn: '2026-01-05', source: 'tested', ...o });
const putMark = (athleteId: string, exerciseId: string, b: unknown, token = w.coachToken) => api<any>(w.app, 'PUT', `/v1/athletes/${athleteId}/marks/${exerciseId}`, { token, body: b });
const list = (athleteId: string, token = w.coachToken) => api<any>(w.app, 'GET', `/v1/athletes/${athleteId}/marks`, { token });
const count = async (athleteId: string) => (await rows(w, 'SELECT count(*)::int AS n FROM athlete_marks WHERE athlete_id = $1', [athleteId]))[0].n as number;

describe('critério 5: gravação e leitura', () => {
  it('exercício de força cria; o mesmo dia corrige sem criar segunda linha; datas diferentes criam linhas e a lista traz só a mais recente', async () => {
    const s = await student(w);
    const a = await putMark(s.id, strength, body(100));
    expect([a.status, a.body]).toEqual([200, { exerciseId: strength, exerciseNamePt: 'Agachamento Marca', oneRmKg: 100, measuredOn: '2026-01-05', source: 'tested' }]);
    const fix = await putMark(s.id, strength, body(105.5, { source: 'estimated' }));
    expect([fix.body.oneRmKg, fix.body.source]).toEqual([105.5, 'estimated']);
    expect(await count(s.id)).toBe(1);
    await putMark(s.id, strength, body(110, { measuredOn: '2026-02-05' }));
    expect(await count(s.id)).toBe(2);
    const l = await list(s.id);
    expect(l.body).toEqual({ marks: [{ exerciseId: strength, exerciseNamePt: 'Agachamento Marca', oneRmKg: 110, measuredOn: '2026-02-05', source: 'tested' }] });
  });
  it('a lista vem por nome do exercício e cada aluno só vê as próprias marcas', async () => {
    const s = await student(w);
    const other = await student(w);
    const zeta = await newExercise(w, { name: 'Zeta Marca' });
    const alfa = await newExercise(w, { name: 'Alfa Marca' });
    const base = await newExercise(w, { name: 'Base Marca', tenant: null });
    for (const e of [zeta, alfa, base]) await putMark(s.id, e, body(60));
    await putMark(other.id, strength, body(200));
    expect((await list(s.id)).body.marks.map((m: any) => m.exerciseNamePt)).toEqual(['Alfa Marca', 'Base Marca', 'Zeta Marca']);
    expect((await list(other.id)).body.marks.map((m: any) => m.oneRmKg)).toEqual([200]);
    expect((await list('me', s.token)).body.marks).toHaveLength(3);
  });
  it('exercício de cardio, arquivado, inexistente e de outra equipe dão MARK_EXERCISE_INVALID com o motivo certo, sem gravar', async () => {
    const s = await student(w);
    const cardio = await newExercise(w, { kind: 'cardio' });
    const archived = await newExercise(w, { archived: true });
    const cases: [string, string][] = [[cardio, 'not_strength'], [archived, 'archived'], [randomUUID(), 'not_found'], [w.B.ids.exerciseId!, 'not_found']];
    for (const [id, reason] of cases) {
      const r = await putMark(s.id, id, body(100));
      expect(errBody(r), reason).toMatchObject({ status: 422, code: 'MARK_EXERCISE_INVALID', details: [{ reason }] });
    }
    expect(await count(s.id)).toBe(0);
  });
  it('0, 1000, valores negativos e 80,555 são recusados (formato, 400)', async () => {
    const s = await student(w);
    for (const kg of [0, -5, 1000, 80.555]) expect((await putMark(s.id, strength, body(kg))).status, String(kg)).toBe(400);
    expect(await putMark(s.id, strength, { oneRmKg: 100, measuredOn: '05/01/2026', source: 'tested' }).then((r) => r.status)).toBe(400);
    expect(await count(s.id)).toBe(0);
  });
  it('quem grava: o aluno a própria; o treinador a do aluno vinculado; administrador, treinador sem vínculo e outra equipe não', async () => {
    const s = await student(w);
    expect((await putMark(s.id, strength, body(90), s.token)).status).toBe(200);
    expect((await putMark('me', strength, body(91, { measuredOn: '2026-01-06' }), s.token)).status).toBe(200);
    expect((await putMark(s.id, strength, body(92, { measuredOn: '2026-01-07' }))).status).toBe(200);
    const before = await count(s.id);
    for (const token of [w.A.tokens.admin, w.A.ids.otherCoachToken!, w.A.ids.adminCoachToken!]) expect((await putMark(s.id, strength, body(95, { measuredOn: '2026-01-08' }), token)).status).toBe(403);
    expect((await putMark(s.id, strength, body(95, { measuredOn: '2026-01-08' }), w.B.tokens.coach)).status).toBe(404);
    const other = await student(w);
    expect((await putMark(other.id, strength, body(95), s.token)).status).toBe(403); // aluno em marca de outro aluno
    expect(await count(s.id)).toBe(before);
    for (const token of [w.A.tokens.admin, w.A.ids.otherCoachToken!]) expect((await list(s.id, token)).status).toBe(403);
    expect((await list(s.id, w.B.tokens.athlete)).status).toBe(404);
  });
  it('data futura (muito adiante) dá 422 e nada é gravado', async () => {
    const s = await student(w);
    const r = await putMark(s.id, strength, body(100, { measuredOn: '2999-01-01' }));
    expect([r.status, r.body.error.code]).toEqual([422, 'VALIDATION_FAILED']);
    expect(await count(s.id)).toBe(0);
  });
});

describe('L-32: plausibilidade', () => {
  it('primeira marca: só o teto de 300 vale. 300,00 passa; 300,01 dá 409 sem gravar e passa com confirmUnusual', async () => {
    const s = await student(w);
    expect((await putMark(s.id, strength, body(300))).status).toBe(200);
    const t = await student(w);
    const r = await putMark(t.id, strength, body(300.01));
    expect(errBody(r)).toMatchObject({ status: 409, code: 'MARK_CONFIRM_REQUIRED', details: [{ oneRmKg: 300.01, previousKg: null }] });
    expect(await count(t.id)).toBe(0);
    expect((await putMark(t.id, strength, body(300.01, { confirmUnusual: true }))).status).toBe(200);
    expect(await count(t.id)).toBe(1);
  });
  it('sobre 100,00: 130,00 passa e 130,01 exige confirmação (nada gravado), e o 409 traz a marca anterior', async () => {
    const s = await student(w);
    await putMark(s.id, strength, body(100));
    expect((await putMark(s.id, strength, body(130, { measuredOn: '2026-01-06' }))).status).toBe(200);
    const t = await student(w);
    await putMark(t.id, strength, body(100));
    const r = await putMark(t.id, strength, body(130.01, { measuredOn: '2026-01-06' }));
    expect(errBody(r)).toMatchObject({ status: 409, code: 'MARK_CONFIRM_REQUIRED', details: [{ oneRmKg: 130.01, previousKg: 100 }] });
    expect(await count(t.id)).toBe(1);
    expect((await putMark(t.id, strength, body(130.01, { measuredOn: '2026-01-06', confirmUnusual: true }))).status).toBe(200);
  });
  it('uma queda grande não exige confirmação; corrigir o valor do mesmo dia compara com a marca anterior a ele', async () => {
    const s = await student(w);
    await putMark(s.id, strength, body(200));
    expect((await putMark(s.id, strength, body(50, { measuredOn: '2026-01-06' }))).status).toBe(200);
    // corrigir o dia 06 de 50 para 70: a marca anterior ao dia 06 é 200, então passa
    expect((await putMark(s.id, strength, body(70, { measuredOn: '2026-01-06' }))).status).toBe(200);
    // o primeiro dia não tem anterior: 100 -> 250 no mesmo dia só olha o teto
    const t = await student(w);
    await putMark(t.id, strength, body(100));
    expect((await putMark(t.id, strength, body(250))).status).toBe(200);
  });
});

describe('data de hoje no fuso da equipe (relógio fixo na borda da meia-noite de Brasília)', () => {
  it('às 23:59:59 de Brasília o dia seguinte é futuro (422) e o dia corrente passa; um segundo depois o dia seguinte passa', async () => {
    const s = await student(w);
    const svc = w.app.get(MarksService);
    const coach = actorOf(w.A.coachId, { coach: true });
    const call = (measuredOn: string, now: string) =>
      asActor(w, w.A.tenantId, coach, () => svc.put(coach, s.id, strength, { oneRmKg: 100, measuredOn, source: 'tested' }, new Date(now)));
    await expect(call('2027-01-05', '2027-01-05T02:59:59Z')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    expect(await count(s.id)).toBe(0);
    expect((await call('2027-01-04', '2027-01-05T02:59:59Z')).measuredOn).toBe('2027-01-04');
    expect((await call('2027-01-05', '2027-01-05T03:00:00Z')).measuredOn).toBe('2027-01-05');
    await expect(call('2027-01-06', '2027-01-05T03:00:00Z')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('critério 6: funções do motor', () => {
  it('currentMarks devolve { exerciseId: kg } da marca mais recente; currentMarkDates devolve a data dela; marcas de outro aluno não entram', async () => {
    const s = await student(w);
    const other = await student(w);
    const second = await newExercise(w, { name: 'Segundo Motor' });
    await putMark(s.id, strength, body(100));
    await putMark(s.id, strength, body(110, { measuredOn: '2026-03-01' }));
    await putMark(s.id, second, body(60, { measuredOn: '2026-02-01' }));
    await putMark(other.id, strength, body(250));
    const svc = w.app.get(MarksService);
    const coach = actorOf(w.A.coachId, { coach: true });
    const out = await asActor(w, w.A.tenantId, coach, () =>
      inTx(w, async () => {
        const grant = await w.app.get(AccessGate).forAthlete(coach, s.id, { link: true }, 'athlete.marks');
        return { marks: await svc.currentMarks(grant), dates: await svc.currentMarkDates(grant) };
      }),
    );
    expect(out).toEqual({ marks: { [strength]: 110, [second]: 60 }, dates: { [strength]: '2026-03-01', [second]: '2026-02-01' } });
  });
});
