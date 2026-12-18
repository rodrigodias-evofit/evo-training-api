// HIST-ET-020, TP-14: 20 chamadas simultâneas de POST /v1/athletes/:id/weeks com a mesma Idempotency-Key e o mesmo corpo
// criam exatamente 1 semana e devolvem a mesma resposta. A mesma chave com outro corpo recebe 422 IDEMPOTENCY_KEY_REUSED.
// Roda contra a pilha real, com o aluno da equipe B (o ciclo usa a equipe A e não pode ganhar semana a mais).
// Quem chega enquanto a primeira chamada ainda roda recebe 409 IDEMPOTENCY_IN_PROGRESS e repete depois de retryAfterSec, como o cliente faz.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApi, sleep } from './helpers/api.js';
import { DbCount } from './helpers/db-count.js';
import { loadSeed, type Seed } from './helpers/seed.js';
import { stack, stackReady } from './helpers/stack.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- respostas conferidas campo a campo */
type Any = any;

describe.skipIf(!stackReady)('idempotência da criação de semana (TP-14)', { timeout: 120_000 }, () => {
  let seed: Seed;
  let api: ReturnType<typeof makeApi>;
  let counter: DbCount;
  let coach = '';
  // Longe da semana de hoje: a regra WEEK_OVERLAP recusa outra semana a menos de 7 dias.
  const startDate = new Date(Date.now() + 70 * 86_400_000).toISOString().slice(0, 10);
  const key = randomUUID();
  // restrictionConfirmed: o aluno B não deu a autorização health; sem a caixa, toda chamada recebe 409 RESTRICTION_CONFIRM_REQUIRED.
  const body = { startDate, intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true };

  beforeAll(async () => {
    seed = loadSeed();
    api = makeApi(stack().apiUrl);
    counter = new DbCount(stack().db);
    coach = await api.login(seed.B.coach.email);
    // A semente completa só a ficha do aluno A; sem ficha completa a criação responde 422 PROFILE_INCOMPLETE.
    const profile = await api.put(`/v1/athletes/${seed.B.athlete.id}/profile`, { goal: 'general', level: 'beginner', daysPerWeek: 3, minutesPerSession: 45, equipment: ['dumbbell'] }, { token: coach });
    expect(profile.status).toBe(200);
  });
  afterAll(async () => {
    await counter?.close();
  });

  const path = () => `/v1/athletes/${seed.B.athlete.id}/weeks`;

  /** Uma chamada do cliente: repete enquanto a API diz IDEMPOTENCY_IN_PROGRESS. Devolve a resposta final e quantas vezes viu o 409. */
  async function clientCall(): Promise<{ status: number; body: Any; inProgress: number }> {
    let inProgress = 0;
    for (let i = 0; i < 40; i++) {
      const r = await api.post<Any>(path(), body, { token: coach, idempotencyKey: key });
      if (r.status === 409 && r.body?.error?.code === 'IDEMPOTENCY_IN_PROGRESS') {
        inProgress += 1;
        await sleep(Math.max(100, 1000 * (r.body.error.retryAfterSec ?? 0)));
        continue;
      }
      return { status: r.status, body: r.body, inProgress };
    }
    throw new Error('IDEMPOTENCY_IN_PROGRESS sem fim depois de 40 tentativas');
  }

  it('20 chamadas simultâneas com a mesma chave criam 1 semana e devolvem a mesma resposta', async () => {
    const before = await counter.count(seed.B.teamId, 'weeks', 'athlete_id = $1::uuid AND start_date = $2::date', seed.B.athlete.id, startDate);
    expect(before).toBe(0);
    const results = await Promise.all(Array.from({ length: 20 }, () => clientCall()));
    expect(results.map((r) => `${r.status} ${r.body?.error?.code ?? ''}`.trim())).toEqual(Array(20).fill('202'));
    const first = results[0]!.body;
    expect(first.weekId).toMatch(/^[0-9a-f-]{36}$/);
    for (const r of results) expect(r.body).toEqual(first);
    expect(await counter.count(seed.B.teamId, 'weeks', 'athlete_id = $1::uuid AND start_date = $2::date', seed.B.athlete.id, startDate)).toBe(1);
    expect(await counter.count(seed.B.teamId, 'week_versions', 'week_id = $1::uuid', first.weekId)).toBe(1);
    console.log(`idempotência: ${results.reduce((n, r) => n + r.inProgress, 0)} respostas IDEMPOTENCY_IN_PROGRESS antes da resposta final`);
  });

  it('a mesma chave com outro corpo recebe 422 IDEMPOTENCY_KEY_REUSED e não cria nada', async () => {
    const r = await api.post<Any>(path(), { ...body, intent: 'segurar' }, { token: coach, idempotencyKey: key });
    expect(`${r.status} ${r.body?.error?.code}`).toBe('422 IDEMPOTENCY_KEY_REUSED');
    expect(await counter.count(seed.B.teamId, 'weeks', 'athlete_id = $1::uuid', seed.B.athlete.id)).toBe(1);
  });
});
