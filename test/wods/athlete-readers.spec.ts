// Ficha de verdade (HIST-ET-011) ligada ao quadro e à conversão: nenhuma porta de teste neste arquivo.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { movement, newAthlete, setup, wodBody, type Env, type Person } from './support.js';

let env: Env;
let a1: Person;
let a2: Person;
const coach = () => env.A.tokens.coach;

beforeAll(async () => {
  env = await setup('wodreaders', true);
  a1 = await newAthlete(env.admin, env.A, 'Aluno Exemplo Um');
  a2 = await newAthlete(env.admin, env.A, 'Aluno Exemplo Dois');
});
afterAll(async () => { await env?.close(); });

it('o quadro obedece à opção que o próprio aluno grava, na chamada seguinte', async () => {
  const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)]));
  const wodId = made.body.id as string;
  expect((await env.send('POST', `/v1/wods/${wodId}/publish`, coach(), {}, { 'idempotency-key': randomUUID() })).status).toBe(200);
  for (const [p, ms] of [[a1, 70000], [a2, 60000]] as const) {
    await env.admin.query(
      `INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, performed_at) VALUES ($1, $2, $3, 'rx', 'time', $4, now())`,
      [env.A.tenantId, wodId, p.id, ms],
    );
  }
  // O aluno não recebe o id do colega (auditoria final): a linha do colega aparece pelo nome, com athleteId nulo.
  const seen = async () => ((await env.get(`/v1/wods/${wodId}/board`, a1.token)).body.groups[0].entries as { athleteId: string | null; athleteName: string | null }[]).map((e) => e.athleteId ?? e.athleteName);
  const show = async (on: boolean) => expect((await env.send('PUT', '/v1/athletes/me/preferences', a2.token, { showOnBoard: on })).status).toBe(204);
  expect(await seen()).toEqual([a1.id]); // sem ficha: a opção nasce desligada
  await show(true);
  expect(await seen()).toEqual([a2.name, a1.id]);
  await show(false);
  expect(await seen()).toEqual([a1.id]);
});

it('a conversão conta só quem não tem o equipamento na ficha que o treinador grava', async () => {
  const bike = (await env.admin.query(
    `SELECT e.id FROM exercises e JOIN exercise_equipment q ON q.exercise_id = e.id WHERE e.tenant_id IS NULL AND q.equipment_code = 'bike' ORDER BY e.id LIMIT 1`,
  )).rows[0].id as string;
  const cohort = await env.send('POST', '/v1/cohorts', coach(), { name: 'Turma da ficha', athleteIds: [a1.id, a2.id] });
  const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(bike, { reps: null, calories: 20 })], { cohortId: cohort.body.id }));
  const missing = async () =>
    ((await env.get(`/v1/wods/${made.body.id}`, coach())).body.conversions as { missingEquipment: string; athletesMissing: number }[]).find((c) => c.missingEquipment === 'bike')?.athletesMissing ?? 0;
  const own = async (p: Person) => {
    const body = { goal: 'general', level: 'beginner', daysPerWeek: 3, minutesPerSession: 60, equipment: ['bike'] };
    expect((await env.send('PUT', `/v1/athletes/${p.id}/profile`, coach(), body)).status).toBe(200);
  };
  expect(await missing()).toBe(2);
  await own(a1);
  expect(await missing()).toBe(1);
  await own(a2);
  expect(await missing()).toBe(0);
});
