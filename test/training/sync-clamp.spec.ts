/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 6: relógio do aparelho. Mais de 24 h à frente do banco vira a hora do banco; atrasado fica como veio.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { buildTrainingWorld, newAthlete, one, op, publishedWeekFor, sessionData, setData, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
let sessionId: string;
beforeAll(async () => {
  w = await buildTrainingWorld('syncclamp');
  sessionId = randomUUID();
  await one(w, op('session', sessionData(w.A), { id: sessionId }));
});
afterAll(async () => { await w?.close(); });

const H = 3_600_000;
const at = (ms: number): string => new Date(Date.now() + ms).toISOString();
const setRow = async (id: string) => (await w.admin.query('SELECT performed_at, received_at FROM workout_sets WHERE id = $1', [id])).rows[0];
const near = (d: Date, ms = 20_000) => Math.abs(d.getTime() - Date.now()) < ms;

describe('performedAt da série', () => {
  it('25 h no futuro: trocado pela hora do banco, com clamped true', async () => {
    const id = randomUUID();
    const r = await one(w, op('set', setData(w.A, sessionId, { setNo: 1, performedAt: at(25 * H) }), { id }));
    expect(r).toMatchObject({ result: 'applied', clamped: true });
    expect(near((await setRow(id)).performed_at)).toBe(true);
  });
  it('23 h no futuro: fica como veio, sem a marca clamped', async () => {
    const id = randomUUID();
    const sent = at(23 * H);
    const r = await one(w, op('set', setData(w.A, sessionId, { setNo: 2, performedAt: sent }), { id }));
    expect(r.result).toBe('applied');
    expect(r.clamped).toBeUndefined();
    expect((await setRow(id)).performed_at.toISOString()).toBe(sent);
  });
  it('3 dias adiantado: trocado, com clamped true', async () => {
    const id = randomUUID();
    expect(await one(w, op('set', setData(w.A, sessionId, { setNo: 3, performedAt: at(72 * H) }), { id }))).toMatchObject({ result: 'applied', clamped: true });
    expect(near((await setRow(id)).performed_at)).toBe(true);
  });
  it('3 dias atrasado: a data fica como veio e received_at é a do servidor', async () => {
    const id = randomUUID();
    const sent = at(-72 * H);
    const r = await one(w, op('set', setData(w.A, sessionId, { setNo: 4, performedAt: sent }), { id }));
    expect(r.result).toBe('applied');
    expect(r.clamped).toBeUndefined();
    const row = await setRow(id);
    expect(row.performed_at.toISOString()).toBe(sent);
    expect(near(row.received_at)).toBe(true);
  });
});

describe('startedAt e finishedAt da sessão', () => {
  const sessionRow = async (id: string) => (await w.admin.query('SELECT started_at, finished_at FROM workout_sessions WHERE id = $1', [id])).rows[0];
  it('finishedAt 25 h no futuro: trocado, com clamped true', async () => {
    const id = randomUUID();
    const r = await one(w, op('session', sessionData(w.A, { startedAt: at(-2 * H), finishedAt: at(25 * H) }), { id }));
    expect(r).toMatchObject({ result: 'applied', clamped: true });
    expect(near((await sessionRow(id)).finished_at)).toBe(true);
  });
  it('finishedAt 23 h no futuro: fica como veio', async () => {
    const id = randomUUID();
    const finished = at(23 * H);
    const r = await one(w, op('session', sessionData(w.A, { startedAt: at(-2 * H), finishedAt: finished }), { id }));
    expect(r.clamped).toBeUndefined();
    expect((await sessionRow(id)).finished_at.toISOString()).toBe(finished);
  });
  it('startedAt e finishedAt 3 dias adiantados: os dois viram a hora do banco e a sessão entra', async () => {
    const id = randomUUID();
    const r = await one(w, op('session', sessionData(w.A, { startedAt: at(72 * H), finishedAt: at(73 * H) }), { id }));
    expect(r).toMatchObject({ result: 'applied', clamped: true });
    const row = await sessionRow(id);
    expect([near(row.started_at), near(row.finished_at)]).toEqual([true, true]);
  });
  it('finishedAt antes de startedAt: rejected/VALIDATION', async () => {
    const id = randomUUID();
    const r = await one(w, op('session', sessionData(w.A, { startedAt: at(-1 * H), finishedAt: at(-2 * H) }), { id }));
    expect(r).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
    expect((await w.admin.query('SELECT 1 FROM workout_sessions WHERE id = $1', [id])).rowCount).toBe(0);
  });
  it('depois do ajuste: início adiantado (vira agora) e fim 1 h atrás (passado) viram VALIDATION', async () => {
    const r = await one(w, op('session', sessionData(w.A, { startedAt: at(72 * H), finishedAt: at(-1 * H) })));
    expect(r).toMatchObject({ result: 'rejected', code: 'VALIDATION' });
  });
});

describe('relógio atrasado 3 dias e a ordem da rota 65', () => {
  it('a sessão e a série entram com a data do aparelho; a lista ordena pelo dia e, dentro do dia, por received_at (a última a chegar vem primeiro)', async () => {
    const a = await newAthlete(w);
    const week = await publishedWeekFor(w, a.id);
    const day = '2026-10-10';
    const mk = (startedAt: string, id: string) => op('session', sessionData(w.A, { weekVersionId: week.versionId, startedAt }), { id });
    const first = randomUUID();
    const second = randomUUID();
    await one(w, mk(`${day}T15:00:00.000Z`, first), a.token); // chegou primeiro, mas "mais tarde" no relógio do aparelho
    await one(w, mk(`${day}T09:00:00.000Z`, second), a.token); // chegou depois, com hora mais cedo no mesmo dia
    const old = randomUUID();
    await one(w, mk(at(-72 * H), old), a.token);
    const list = await api<any>(w.app, 'GET', '/v1/athletes/me/sessions', { token: a.token });
    expect(list.body.items.map((i: any) => i.id)).toEqual([old, second, first]); // o dia de hoje-3 vem antes de 10/10; dentro de 10/10, received_at decide
    expect((await w.admin.query('SELECT started_at FROM workout_sessions WHERE id = $1', [old])).rows[0].started_at.toISOString()).toBe(new Date(list.body.items[0].startedAt).toISOString());
  });
});
