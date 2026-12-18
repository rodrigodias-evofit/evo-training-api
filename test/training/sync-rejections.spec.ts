/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critérios 4 e 5: recusas por operação (nada grava, o lote continua) e `athlete_id` sempre da sessão.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTrainingWorld, count, freeLimiter, newAthlete, one, op, publishedWeekFor, sessionData, setData, sync, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
let sessionId: string;
beforeAll(async () => {
  w = await buildTrainingWorld('syncrej');
  sessionId = randomUUID();
  expect(await one(w, op('session', sessionData(w.A), { id: sessionId }))).toMatchObject({ result: 'applied' });
});
afterAll(async () => { await w?.close(); });

const code = (r: any) => [r.result, r.code, r.action];

describe('pai ausente (PARENT_MISSING, o aparelho tenta de novo)', () => {
  it('série com sessão inexistente, apagada ou de outro aluno', async () => {
    expect(code(await one(w, op('set', setData(w.A, randomUUID()))))).toEqual(['rejected', 'PARENT_MISSING', 'retry']);
    const other = await newAthlete(w);
    expect(code(await one(w, op('set', setData(w.A, sessionId)), other.token))).toEqual(['rejected', 'PARENT_MISSING', 'retry']);
    const gone = randomUUID();
    await one(w, op('session', sessionData(w.A), { id: gone }));
    await one(w, op('session', sessionData(w.A), { id: gone, rev: 2, deleted: true }));
    expect(code(await one(w, op('set', setData(w.A, gone))))).toEqual(['rejected', 'PARENT_MISSING', 'retry']);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE session_id = ANY($1)', [[sessionId, gone]])).toBe(0);
  });

  it('sessão numa versão rascunho, inexistente ou de outro aluno; e a versão do próprio aluno vale', async () => {
    const week = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [w.A.tenantId, w.A.athleteId, w.A.coachId, '2030-01-07'])).rows[0].id;
    const draft = (await w.admin.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by) VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3) RETURNING id`,
      [w.A.tenantId, week, w.A.coachId])).rows[0].id;
    expect(code(await one(w, op('session', sessionData(w.A, { weekVersionId: draft }))))).toEqual(['rejected', 'PARENT_MISSING', 'retry']);
    expect(code(await one(w, op('session', sessionData(w.A, { weekVersionId: randomUUID() }))))).toEqual(['rejected', 'PARENT_MISSING', 'retry']);
    const other = await newAthlete(w);
    const theirs = await publishedWeekFor(w, other.id);
    expect(code(await one(w, op('session', sessionData(w.A, { weekVersionId: theirs.versionId }))))).toEqual(['rejected', 'PARENT_MISSING', 'retry']);
    expect((await one(w, op('session', sessionData(w.A, { weekVersionId: theirs.versionId })), other.token)).result).toBe('applied');
  });
});

describe('dado inválido (VALIDATION, recusa definitiva)', () => {
  it('carga 1000, RPE 10,3, RPE fora do passo de 0,5, campo extra e tipo errado', async () => {
    for (const bad of [{ loadKg: 1000 }, { rpe: 10.3 }, { rpe: 7.3 }, { rpe: 0.5 }, { reps: 1000 }, { setNo: 100 }, { extra: 1 }, { done: 'sim' }, { performedAt: 'ontem' }, { sessionId: 'nao-e-uuid' }]) {
      expect(code(await one(w, op('set', setData(w.A, sessionId, bad)))), JSON.stringify(bad)).toEqual(['rejected', 'VALIDATION', 'give_up']);
    }
    expect(code(await one(w, op('session', sessionData(w.A, { effortRpe: 11 }))))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    expect(code(await one(w, op('session', sessionData(w.A, { dayIndex: 8 }))))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    expect(code(await one(w, op('session', sessionData(w.A, { note: 'x'.repeat(501) }))))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    expect(code(await one(w, op('session', 'texto')))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE session_id = $1', [sessionId])).toBe(0);
  });

  it('exercício que a equipe não vê (de outra equipe) e item que não é da semana da sessão', async () => {
    expect(code(await one(w, op('set', setData(w.A, sessionId, { exerciseId: w.B.ids.exerciseId }))))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    expect(code(await one(w, op('set', setData(w.A, sessionId, { weekItemId: w.B.ids.weekItemId }))))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    expect(code(await one(w, op('set', setData(w.A, sessionId, { weekItemId: randomUUID() }))))).toEqual(['rejected', 'VALIDATION', 'give_up']);
  });

  it('dado inválido não vira entidade não suportada', async () => {
    expect((await one(w, op('set', { lixo: true }))).code).toBe('VALIDATION');
  });
});

describe('mesma (sessão, item, número) com id diferente (DUPLICATE_RESULT)', () => {
  it('a segunda série ativa é recusada; depois de apagar a primeira, a segunda entra', async () => {
    const s = randomUUID();
    await one(w, op('session', sessionData(w.A), { id: s }));
    const first = randomUUID();
    expect((await one(w, op('set', setData(w.A, s, { setNo: 3 }), { id: first }))).result).toBe('applied');
    expect(code(await one(w, op('set', setData(w.A, s, { setNo: 3, loadKg: 70 }))))).toEqual(['rejected', 'DUPLICATE_RESULT', 'give_up']);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE session_id = $1', [s])).toBe(1);
    await one(w, op('set', setData(w.A, s, { setNo: 3 }), { id: first, rev: 2, deleted: true }));
    expect((await one(w, op('set', setData(w.A, s, { setNo: 3, loadKg: 70 })))).result).toBe('applied');
  });

  it('duas séries iguais com ids diferentes no mesmo lote: uma entra e a outra volta DUPLICATE_RESULT', async () => {
    const s = randomUUID();
    freeLimiter(w);
    const r = await sync(w, [op('session', sessionData(w.A), { id: s }), op('set', setData(w.A, s, { setNo: 9 })), op('set', setData(w.A, s, { setNo: 9 }))]);
    expect(r.body.results.map((x: any) => x.code ?? x.result)).toEqual(['applied', 'applied', 'DUPLICATE_RESULT']);
  });
});

describe('id em uso por outro (ID_CONFLICT, o aparelho troca o id)', () => {
  it('linha de outro aluno da mesma equipe e linha de outra equipe', async () => {
    const other = await newAthlete(w);
    const theirs = await publishedWeekFor(w, other.id);
    const mine = randomUUID();
    await one(w, op('session', sessionData(w.A, { weekVersionId: theirs.versionId }), { id: mine }), other.token);
    // outro aluno, mesma equipe: o id já é da linha de `other`
    expect(code(await one(w, op('session', sessionData(w.A), { id: mine, rev: 5 })))).toEqual(['rejected', 'ID_CONFLICT', 'retry_with_new_id']);
    // outra equipe: a RLS esconde a linha e o INSERT dá 42501
    expect(code(await one(w, op('session', sessionData(w.A), { id: w.B.ids.workoutSessionId! })))).toEqual(['rejected', 'ID_CONFLICT', 'retry_with_new_id']);
    expect(code(await one(w, op('set', setData(w.A, sessionId), { id: w.B.ids.workoutSetId! })))).toEqual(['rejected', 'ID_CONFLICT', 'retry_with_new_id']);
    expect((await w.admin.query('SELECT athlete_id, tenant_id FROM workout_sessions WHERE id = $1', [mine])).rows[0]).toEqual({ athlete_id: other.id, tenant_id: w.A.tenantId });
    expect((await w.admin.query('SELECT athlete_id, tenant_id, client_rev FROM workout_sessions WHERE id = $1', [w.B.ids.workoutSessionId])).rows[0]).toEqual({ athlete_id: w.B.athleteId, tenant_id: w.B.tenantId, client_rev: 1 });
  });
});

describe('athlete_id vem da sessão, nunca do corpo (critério 5)', () => {
  it('athleteId dentro de data é recusado por .strict(); athleteId na operação ou no lote derruba o lote com 400', async () => {
    const other = await newAthlete(w);
    expect(code(await one(w, op('session', { ...sessionData(w.A), athleteId: other.id })))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    expect(code(await one(w, op('set', { ...setData(w.A, sessionId), athleteId: other.id })))).toEqual(['rejected', 'VALIDATION', 'give_up']);
    freeLimiter(w);
    const inOp = await sync(w, [{ ...op('session', sessionData(w.A)), athleteId: other.id } as any]);
    expect([inOp.status, inOp.body.error.code]).toEqual([400, 'VALIDATION_FAILED']);
    const inBatch = await sync(w, [op('session', sessionData(w.A))], w.A.tokens.athlete, { athleteId: other.id, tenantId: w.B.tenantId });
    expect([inBatch.status, inBatch.body.error.code]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('a sessão gravada fica com o aluno do token e a equipe do token', async () => {
    const id = randomUUID();
    await one(w, op('session', sessionData(w.A), { id }));
    expect((await w.admin.query('SELECT athlete_id, tenant_id FROM workout_sessions WHERE id = $1', [id])).rows[0]).toEqual({ athlete_id: w.A.athleteId, tenant_id: w.A.tenantId });
  });
});

describe('entidade sem tratador (ENTITY_UNSUPPORTED) e lote que continua', () => {
  it('entidade desconhecida volta rejected/retry_after_update e a operação seguinte é aplicada', async () => { // `meal` (023) e `measurement` (025) ganharam tratador
    const id = randomUUID();
    freeLimiter(w);
    const r = await sync(w, [op('entidade_futura', { x: 1 }), op('session', sessionData(w.A), { id })]);
    expect(r.status).toBe(200);
    expect(code(r.body.results[0])).toEqual(['rejected', 'ENTITY_UNSUPPORTED', 'retry_after_update']);
    expect(r.body.results[1].result).toBe('applied');
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = $1', [id])).toBe(1);
  });
});

describe('uma recusa não deixa meia gravação', () => {
  it('lote com sessão válida, série inválida e série válida: só as válidas entram', async () => {
    const s = randomUUID();
    const bad = randomUUID();
    const good = randomUUID();
    freeLimiter(w);
    const r = await sync(w, [op('session', sessionData(w.A), { id: s }), op('set', setData(w.A, s, { setNo: 1, loadKg: 5000 }), { id: bad }), op('set', setData(w.A, s, { setNo: 2 }), { id: good })]);
    expect(r.body.results.map((x: any) => x.result)).toEqual(['applied', 'rejected', 'applied']);
    expect((await w.admin.query('SELECT id FROM workout_sets WHERE session_id = $1', [s])).rows.map((x) => x.id)).toEqual([good]);
  });
});
