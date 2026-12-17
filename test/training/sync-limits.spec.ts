/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 7: limites do lote (tamanho, quantidade, ritmo) e papel.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { buildTrainingWorld, count, freeLimiter, newAthlete, op, sessionData, sync, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('synclim'); });
afterAll(async () => { await w?.close(); });

describe('tamanho e quantidade (nada é aplicado)', () => {
  it('101 operações: 413 BATCH_TOO_LARGE com o limite que estourou; 100 passam', async () => {
    const mk = (n: number) => Array.from({ length: n }, () => op('session', sessionData(w.A)));
    freeLimiter(w);
    const big = await sync(w, mk(101));
    expect([big.status, big.body.error.code, big.body.error.details]).toEqual([413, 'BATCH_TOO_LARGE', [{ reason: 'ops', max: 100 }]]);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE athlete_id = $1', [w.A.athleteId])).toBe(1); // só a da fixture
    const ok = await sync(w, mk(100));
    expect([ok.status, ok.body.results.length]).toEqual([200, 100]);
  });

  it('corpo acima de 524288 bytes: 413 BATCH_TOO_LARGE (bytes), mesmo com poucas operações', async () => {
    freeLimiter(w);
    const huge = op('session', sessionData(w.A, { note: 'x'.repeat(600_000) }));
    const r = await sync(w, [huge]);
    expect([r.status, r.body.error.code, r.body.error.details]).toEqual([413, 'BATCH_TOO_LARGE', [{ reason: 'bytes', max: 524_288 }]]);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = $1', [huge.id])).toBe(0);
  });

  it('corpo acima do limite do leitor de corpo do servidor (1 MB): 413, e nada é aplicado (o código do erro é o do filtro da plataforma, VALIDATION_FAILED: desvio registrado)', async () => {
    freeLimiter(w);
    const lost = op('session', sessionData(w.A, { note: 'x'.repeat(1_200_000) }));
    const r = await sync(w, [lost]);
    expect(r.status).toBe(413);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = $1', [lost.id])).toBe(0);
  });

  it('lote vazio: 422 VALIDATION_FAILED; corpo fora do formato: 400', async () => {
    freeLimiter(w);
    const empty = await sync(w, []);
    expect([empty.status, empty.body.error.code]).toEqual([422, 'VALIDATION_FAILED']);
    const noOps = await api<any>(w.app, 'POST', '/v1/sync/batch', { token: w.A.tokens.athlete, body: {} });
    expect([noOps.status, noOps.body.error.code]).toEqual([400, 'VALIDATION_FAILED']);
    const bad = await sync(w, [{ ...op('session', {}), seq: -1 }]);
    expect([bad.status, bad.body.error.code]).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe('ritmo: 30 lotes por minuto por usuário', () => {
  it('o 31º lote no mesmo minuto recebe 429 RATE_LIMITED com retryAfterSec e Retry-After; outro aluno não é afetado; nada do 31º é aplicado', async () => {
    freeLimiter(w);
    const a = await newAthlete(w);
    const other = await newAthlete(w);
    const probe = op('meal', {});
    for (let i = 0; i < 30; i++) expect((await sync(w, [op('meal', {})], a.token)).status).toBe(200);
    const lost = op('session', sessionData(w.A));
    const r = await sync(w, [lost], a.token);
    expect([r.status, r.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect(r.body.error.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(r.body.error.retryAfterSec).toBeLessThanOrEqual(60);
    expect(Number(r.headers.get('retry-after'))).toBe(r.body.error.retryAfterSec);
    expect(await count(w, 'SELECT count(*) AS n FROM workout_sessions WHERE id = $1', [lost.id])).toBe(0);
    expect((await sync(w, [probe], other.token)).status).toBe(200);
  });

  it('lote recusado por tamanho não gasta o limite', async () => {
    freeLimiter(w);
    const a = await newAthlete(w);
    for (let i = 0; i < 40; i++) expect((await sync(w, Array.from({ length: 101 }, () => op('meal', {})), a.token)).status).toBe(413);
    expect((await sync(w, [op('meal', {})], a.token)).status).toBe(200);
  });
});

describe('papel', () => {
  it('treinador, administrador e sem token não enviam lote', async () => {
    freeLimiter(w);
    const body = { ops: [op('meal', {})] };
    for (const [token, status] of [[w.A.tokens.coach, 403], [w.A.tokens.admin, 403], [undefined, 401]] as const) {
      const r = await api<any>(w.app, 'POST', '/v1/sync/batch', { token, body });
      expect(r.status, String(token ? 'com token' : 'sem token')).toBe(status);
    }
    expect(randomUUID()).toBeTruthy();
  });
});
