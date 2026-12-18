/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 8: grupos Rx antes de escalado; ordem de cada tipo de resultado; empate por performed_at.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compare, groupRows, type OrderableRow } from '../../src/modules/wods/domain/board-order.js';
import { movement, newAthlete, setup, wodBody, type Env, type Person } from './support.js';

const row = (over: Partial<OrderableRow>): OrderableRow => ({
  scale: 'rx', resultKind: 'time', timeMs: null, rounds: null, extraReps: null, loadKg: null, performedAt: new Date('2027-01-05T10:00:00Z'), ...over,
});

describe('ordem (unidade)', () => {
  it('tempo: menor primeiro', () => {
    expect([90000, 60000, 75000].map((t) => row({ timeMs: t })).sort(compare.time).map((r) => r.timeMs)).toEqual([60000, 75000, 90000]);
  });
  it('rounds e repetições: mais rounds, depois mais repetições', () => {
    const rs = [[5, 10], [6, 2], [5, 12]].map(([r, e]) => row({ resultKind: 'rounds_reps', rounds: r!, extraReps: e! }));
    expect(rs.sort(compare.rounds_reps).map((r) => [r.rounds, r.extraReps])).toEqual([[6, 2], [5, 12], [5, 10]]);
  });
  it('carga: maior primeiro', () => {
    expect([80, 100].map((k) => row({ resultKind: 'load', loadKg: k })).sort(compare.load).map((r) => r.loadKg)).toEqual([100, 80]);
  });
  it('empate: quem registrou antes fica na frente, nos três tipos', () => {
    const early = new Date('2027-01-05T09:00:00Z');
    const late = new Date('2027-01-05T11:00:00Z');
    expect([row({ timeMs: 1, performedAt: late }), row({ timeMs: 1, performedAt: early })].sort(compare.time).map((r) => r.performedAt)).toEqual([early, late]);
    expect([row({ rounds: 5, extraReps: 5, performedAt: late }), row({ rounds: 5, extraReps: 5, performedAt: early })].sort(compare.rounds_reps).map((r) => r.performedAt)).toEqual([early, late]);
    expect([row({ loadKg: 9, performedAt: late }), row({ loadKg: 9, performedAt: early })].sort(compare.load).map((r) => r.performedAt)).toEqual([early, late]);
  });
  it('groupRows não devolve grupo vazio e põe Rx antes de escalado', () => {
    const g = groupRows([row({ scale: 'scaled', timeMs: 1 }), row({ scale: 'rx', resultKind: 'load', loadKg: 5 })]);
    expect(g.map((x) => [x.scale, x.resultKind])).toEqual([['rx', 'load'], ['scaled', 'time']]);
  });
});

describe('quadro pela API', () => {
  let env: Env;
  let wodId: string;
  const people: Record<string, Person> = {};
  const add = async (key: string, scale: 'rx' | 'scaled', kind: string, v: Record<string, number>, at = '2027-01-05T10:00:00Z') => {
    people[key] = await newAthlete(env.admin, env.A, `Aluno ${key}`);
    await env.admin.query(
      `INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, rounds, extra_reps, load_kg, performed_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [env.A.tenantId, wodId, people[key]!.id, scale, kind, v.t ?? null, v.r ?? null, v.e ?? null, v.k ?? null, at],
    );
  };
  beforeAll(async () => {
    env = await setup('boardorder');
    const made = await env.send('POST', '/v1/wods', env.A.tokens.coach, wodBody([movement(env.A.ids.exerciseFreeId!)]));
    wodId = made.body.id;
    expect((await env.send('POST', `/v1/wods/${wodId}/publish`, env.A.tokens.coach, {}, { 'idempotency-key': randomUUID() })).status).toBe(200);
    // Inseridos fora de ordem de propósito.
    await add('rx-t90', 'rx', 'time', { t: 90000 });
    await add('rx-t60-tarde', 'rx', 'time', { t: 60000 }, '2027-01-05T12:00:00Z');
    await add('rx-t75', 'rx', 'time', { t: 75000 });
    await add('rx-t60-cedo', 'rx', 'time', { t: 60000 }, '2027-01-05T08:00:00Z');
    await add('rx-r5e10', 'rx', 'rounds_reps', { r: 5, e: 10 });
    await add('rx-r6e2', 'rx', 'rounds_reps', { r: 6, e: 2 });
    await add('rx-r5e12', 'rx', 'rounds_reps', { r: 5, e: 12 });
    await add('rx-k80', 'rx', 'load', { k: 80 });
    await add('rx-k100', 'rx', 'load', { k: 100 });
    await add('sc-t80', 'scaled', 'time', { t: 80000 });
    await add('sc-t70', 'scaled', 'time', { t: 70000 });
    await add('sc-k60', 'scaled', 'load', { k: 60 });
    await add('sc-k70', 'scaled', 'load', { k: 70 });
  });
  afterAll(async () => { await env?.close(); });

  it('Rx antes de escalado, e dentro da escala tempo, rounds e carga; cada grupo na ordem da regra', async () => {
    const r = await env.get(`/v1/wods/${wodId}/board`, env.A.tokens.coach);
    expect(r.status).toBe(200);
    expect(r.body.groups.map((g: any) => [g.scale, g.resultKind])).toEqual([
      ['rx', 'time'], ['rx', 'rounds_reps'], ['rx', 'load'], ['scaled', 'time'], ['scaled', 'load'],
    ]);
    const who = (g: any) => g.entries.map((e: any) => e.athleteName);
    const [rxTime, rxRounds, rxLoad, scTime, scLoad] = r.body.groups;
    expect(who(rxTime)).toEqual(['Aluno rx-t60-cedo', 'Aluno rx-t60-tarde', 'Aluno rx-t75', 'Aluno rx-t90']); // empate de 60 s: quem registrou antes
    expect(who(rxRounds)).toEqual(['Aluno rx-r6e2', 'Aluno rx-r5e12', 'Aluno rx-r5e10']);
    expect(who(rxLoad)).toEqual(['Aluno rx-k100', 'Aluno rx-k80']);
    expect(who(scTime)).toEqual(['Aluno sc-t70', 'Aluno sc-t80']);
    expect(who(scLoad)).toEqual(['Aluno sc-k70', 'Aluno sc-k60']);
    for (const g of r.body.groups) expect(g.entries.map((e: any) => e.position)).toEqual(g.entries.map((_: unknown, i: number) => i + 1));
    expect(rxLoad.entries[0]).toMatchObject({ loadKg: 100, timeMs: null, rounds: null, extraReps: null });
    expect(rxRounds.entries[0]).toMatchObject({ rounds: 6, extraReps: 2, timeMs: null, loadKg: null });
  });
});
