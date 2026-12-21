/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-011, critério 3 (equipamento): a rota 30 troca a lista inteira, e lista inválida não grava nada.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { createConsentWorld, type ConsentWorld } from '../consent/world.js';
import { rows, student } from './support.js';

let w: ConsentWorld;
beforeAll(async () => {
  w = await createConsentWorld('athequip', 12);
});
afterAll(async () => {
  await w?.close();
});

const BASE = { goal: 'general', level: 'beginner', daysPerWeek: 3, minutesPerSession: 45 };
const put = (id: string, equipment: unknown) => api<any>(w.app, 'PUT', `/v1/athletes/${id}/profile`, { token: w.coachToken, body: { ...BASE, equipment } });
const stored = async (id: string) => (await rows(w, 'SELECT equipment_code FROM athlete_equipment WHERE athlete_id = $1 ORDER BY 1', [id])).map((r) => r.equipment_code);

describe('equipamento do aluno', () => {
  it('o aluno atualiza só a própria lista e preserva o resto da ficha', async () => {
    const s = await student(w);
    const other = await student(w);
    const save = (body: object) => api(w.app, 'PUT', '/v1/athletes/me/preferences', { token: s.token, body });
    await put(s.id, ['band']);
    await save({ showOnBoard: true });
    expect((await save({ equipment: ['rings'], athleteId: other.id, goal: 'strength' })).status).toBe(204);
    expect(await stored(other.id)).toEqual([]);
    expect((await save({ equipment: ['barbell', 'nao_existe'] })).status).toBe(422);
    expect((await save({ equipment: ['band', 'band'] })).status).toBe(400);
    expect((await save({})).status).toBe(400);
    const sheet = await api(w.app, 'GET', `/v1/athletes/${s.id}/profile`, { token: w.coachToken });
    expect(sheet.body).toMatchObject({ ...BASE, equipment: ['rings'], showOnBoard: true });
    expect((await save({ equipment: [] })).status).toBe(204);
    expect(await stored(s.id)).toEqual([]);
  });

  it('grava as duas linhas e a segunda chamada troca a lista (não acumula)', async () => {
    const s = await student(w);
    const a = await put(s.id, ['barbell', 'dumbbell']);
    expect([a.status, a.body.equipment, a.body.bodyweightOnly]).toEqual([200, ['barbell', 'dumbbell'], false]);
    expect(await stored(s.id)).toEqual(['barbell', 'dumbbell']);
    const b = await put(s.id, ['band']);
    expect(b.body.equipment).toEqual(['band']);
    expect(await stored(s.id)).toEqual(['band']);
  });
  it('lista vazia apaga tudo e o aluno volta a só peso do corpo', async () => {
    const s = await student(w);
    await put(s.id, ['band', 'kettlebell']);
    const r = await put(s.id, []);
    expect([r.body.equipment, r.body.bodyweightOnly]).toEqual([[], true]);
    expect(await stored(s.id)).toEqual([]);
  });
  it('código desconhecido dá 422 e a lista anterior (e a ficha) permanecem', async () => {
    const s = await student(w);
    await put(s.id, ['barbell']);
    const r = await api<any>(w.app, 'PUT', `/v1/athletes/${s.id}/profile`, { token: w.coachToken, body: { ...BASE, goal: 'strength', equipment: ['band', 'nao_existe'] } });
    expect([r.status, r.body.error.code]).toEqual([422, 'VALIDATION_FAILED']);
    expect(await stored(s.id)).toEqual(['barbell']);
    expect((await rows(w, 'SELECT goal FROM athlete_profiles WHERE athlete_id = $1', [s.id]))[0].goal).toBe('general'); // a ficha também não mudou
  });
  it('repetição, mais de 17 itens e formato errado são recusados (400) sem gravar', async () => {
    const s = await student(w);
    await put(s.id, ['band']);
    const eighteen = Array.from({ length: 18 }, (_, i) => `item_${String.fromCharCode(97 + i)}`);
    for (const bad of [['band', 'band'], eighteen, ['Barra'], 'band', null, [1]]) {
      const r = await put(s.id, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await stored(s.id)).toEqual(['band']);
  });
  it('os 17 equipamentos do catálogo cabem na lista', async () => {
    const s = await student(w);
    const all = (await rows(w, 'SELECT code FROM equipment_types ORDER BY code')).map((r) => r.code as string);
    expect(all).toHaveLength(17);
    const r = await put(s.id, all);
    expect([r.status, r.body.equipment]).toEqual([200, all]);
  });
  it('a lista de um aluno não aparece na de outro', async () => {
    const a = await student(w);
    const b = await student(w);
    await put(a.id, ['barbell']);
    await put(b.id, ['band']);
    expect(await stored(a.id)).toEqual(['barbell']);
    expect(await stored(b.id)).toEqual(['band']);
  });
});
