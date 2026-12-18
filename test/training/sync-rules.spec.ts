/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 3: regras de revisão, apagamento e ordem por seq.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TrainingRepository, type SessionWrite } from '../../src/modules/training/infra/training.repository.js';
import { Db } from '../../src/platform/db/index.js';
import { api } from '../support/app.js';
import { openHealth } from '../support/health-text.js';
import { buildTrainingWorld, count, freeLimiter, one, op, resetSeq, sessionData, setData, sync, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('syncrules'); });
afterAll(async () => { await w?.close(); });
const rowOf = async (id: string) => {
  const r = (await w.admin.query('SELECT tenant_id, client_rev, effort_rpe, note_enc, deleted_at, received_at FROM workout_sessions WHERE id = $1', [id])).rows[0];
  return r && { ...r, note: openHealth('workout_sessions', r.tenant_id, id, r.note_enc) }; // a nota fica cifrada no banco (migração 031)
};

describe('revisão (client_rev)', () => {
  it('rev maior atualiza (applied), rev igual é duplicate e rev menor é stale: nada muda nos dois últimos', async () => {
    const id = randomUUID();
    expect(await one(w, op('session', sessionData(w.A, { effortRpe: 6, note: 'um' }), { id, rev: 1 }))).toMatchObject({ result: 'applied', serverRev: 1 });
    const t1 = (await rowOf(id)).received_at as Date;
    expect(await one(w, op('session', sessionData(w.A, { effortRpe: 8, note: 'dois' }), { id, rev: 2 }))).toMatchObject({ result: 'applied', serverRev: 2, action: 'remove' });
    let row = await rowOf(id);
    expect([row.client_rev, Number(row.effort_rpe), row.note]).toEqual([2, 8, 'dois']);
    expect((row.received_at as Date).getTime()).toBeGreaterThan(t1.getTime());
    const t2 = row.received_at as Date;

    expect(await one(w, op('session', sessionData(w.A, { effortRpe: 9, note: 'igual' }), { id, rev: 2 }))).toMatchObject({ result: 'duplicate', serverRev: 2, action: 'remove' });
    expect(await one(w, op('session', sessionData(w.A, { effortRpe: 3, note: 'velha' }), { id, rev: 1 }))).toMatchObject({ result: 'stale', serverRev: 2, action: 'remove' });
    row = await rowOf(id);
    expect([row.client_rev, Number(row.effort_rpe), row.note]).toEqual([2, 8, 'dois']);
    expect((row.received_at as Date).getTime()).toBe(t2.getTime());
  });

  it('a gravação em si só vence com revisão MAIOR: igual e menor não sobrescrevem nem devolvem linha', async () => {
    const id = randomUUID();
    const sw = (rev: number, note: string): SessionWrite => ({
      id, athleteId: w.A.athleteId, weekVersionId: w.A.ids.weekVersionId!, dayIndex: 1, deviceId: randomUUID(), startedAt: '2026-11-02T10:00:00.000Z', finishedAt: null,
      effortRpe: null, note, rev, deleted: false,
    });
    const repo = w.app.get(TrainingRepository);
    const db = w.app.get(Db);
    const write = (x: SessionWrite) => db.asTenant(w.A.tenantId, () => db.transaction(() => repo.upsertSession(x)));
    expect(await write(sw(5, 'cinco'))).toBe(5);
    expect(await write(sw(5, 'igual'))).toBeNull();
    expect(await write(sw(4, 'menor'))).toBeNull();
    expect((await rowOf(id)).note).toBe('cinco');
    expect(await write(sw(6, 'seis'))).toBe(6);
    expect((await rowOf(id)).note).toBe('seis');
  });

  it('o mesmo id com o aluno de outra pessoa nunca é sobrescrito, mesmo com revisão maior (guarda no SQL)', async () => {
    const id = randomUUID();
    const repo = w.app.get(TrainingRepository);
    const db = w.app.get(Db);
    const other = (await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo Dois', 'x', true, '1990-01-01') RETURNING id`, [randomUUID(), w.A.tenantId, `${randomUUID()}@exemplo.test`])).rows[0].id as string;
    const mk = (athleteId: string, rev: number, note: string): SessionWrite => ({ id, athleteId, weekVersionId: w.A.ids.weekVersionId!, dayIndex: 1, deviceId: randomUUID(), startedAt: '2026-11-02T10:00:00.000Z', finishedAt: null, effortRpe: null, note, rev, deleted: false });
    expect(await db.asTenant(w.A.tenantId, () => db.transaction(() => repo.upsertSession(mk(w.A.athleteId, 1, 'dono'))))).toBe(1);
    expect(await db.asTenant(w.A.tenantId, () => db.transaction(() => repo.upsertSession(mk(other, 9, 'invasor'))))).toBeNull();
    expect((await rowOf(id)).note).toBe('dono');
  });
});

describe('apagar (deleted = true)', () => {
  it('grava deleted_at, o registro continua no banco e some das leituras', async () => {
    const sessionId = randomUUID();
    const setId = randomUUID();
    const alive = randomUUID();
    const r = await sync(w, [
      op('session', sessionData(w.A, { startedAt: '2026-11-03T10:00:00.000Z' }), { id: sessionId }),
      op('set', setData(w.A, sessionId, { setNo: 1 }), { id: setId }),
      op('set', setData(w.A, sessionId, { setNo: 2 }), { id: alive }),
    ]);
    expect(r.body.results.map((x: any) => x.result)).toEqual(['applied', 'applied', 'applied']);
    const detail = () => api<any>(w.app, 'GET', `/v1/sessions/${sessionId}`, { token: w.A.tokens.athlete });
    expect((await detail()).body.sets.map((s: any) => s.id).sort()).toEqual([setId, alive].sort());

    expect(await one(w, op('set', setData(w.A, sessionId, { setNo: 1 }), { id: setId, rev: 2, deleted: true }))).toMatchObject({ result: 'applied', serverRev: 2 });
    expect((await detail()).body.sets.map((s: any) => s.id)).toEqual([alive]);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE id = $1 AND deleted_at IS NOT NULL', [setId])).toBe(1);

    expect(await one(w, op('session', sessionData(w.A, { startedAt: '2026-11-03T10:00:00.000Z' }), { id: sessionId, rev: 2, deleted: true }))).toMatchObject({ result: 'applied' });
    expect((await detail()).status).toBe(404);
    const list = await api<any>(w.app, 'GET', `/v1/athletes/me/sessions?from=2026-11-03&to=2026-11-03`, { token: w.A.tokens.athlete });
    expect(list.body.items.map((i: any) => i.id)).not.toContain(sessionId);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = $1', [sessionId])).toBe(1);
    const pack = await api<any>(w.app, 'GET', '/v1/athletes/me/offline-pack', { token: w.A.tokens.athlete });
    expect(pack.body.recentSessions.map((s: any) => s.id)).not.toContain(sessionId);
  });
});

describe('ordem e seq', () => {
  it('as operações são aplicadas por seq crescente mesmo enviadas fora de ordem (a série antes da sessão no corpo)', async () => {
    resetSeq();
    const sessionId = randomUUID();
    const set = op('set', setData(w.A, sessionId), { seq: 20 });
    const session = op('session', sessionData(w.A), { seq: 10, id: sessionId });
    freeLimiter(w);
    const r = await sync(w, [set, session]);
    expect(r.body.results.map((x: any) => [x.seq, x.entity, x.result])).toEqual([[10, 'session', 'applied'], [20, 'set', 'applied']]);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sets WHERE session_id = $1', [sessionId])).toBe(1);
  });

  it('seq repetido no lote: o segundo recebe rejected/VALIDATION e nada dele é gravado', async () => {
    const sessionId = randomUUID();
    const first = op('session', sessionData(w.A), { seq: 50, id: sessionId });
    const second = op('session', sessionData(w.A), { seq: 50 });
    freeLimiter(w);
    const r = await sync(w, [first, second]);
    expect(r.body.results.map((x: any) => [x.result, x.code])).toEqual([['applied', undefined], ['rejected', 'VALIDATION']]);
    expect(r.body.results[1].action).toBe('give_up');
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = ANY($1)', [[first.id, second.id]])).toBe(1);
  });
});
