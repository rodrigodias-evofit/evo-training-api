// Critério 6: limite por usuário (10 de semana por hora, 20 de refeição por dia), com pedidos simultâneos.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { periodOf } from '../../src/modules/ai/domain/period.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, testPasswordHash, type TeamSeed } from '../support/seed-full.js';
import { buildTestAi, type TestAi } from './ai-harness.js';

let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let B: TeamSeed;
let ai: TestAi;
const period = () => periodOf(new Date(), 'America/Sao_Paulo');
const newCoach = async (team: TeamSeed): Promise<string> => {
  const id = randomUUID();
  await admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_coach) VALUES ($1, $2, $3, 'Treinador Exemplo', $4, true)`, [id, team.tenantId, `${id}@exemplo.test`, await testPasswordHash()]);
  return id;
};
const begin = (team: TeamSeed, userId: string, kind: 'week' | 'meal' = 'week') => ai.db.asTenant(team.tenantId, () => ai.service.begin({ kind, requestedBy: userId, athleteId: null }));
const settings = (rs: PromiseSettledResult<unknown>[]) => ({
  ok: rs.filter((r) => r.status === 'fulfilled').length,
  limited: rs.filter((r) => r.status === 'rejected' && (r.reason as { code?: string }).code === 'AI_USER_LIMIT').length,
});

beforeAll(async () => {
  td = await createTestDatabase('ailimit');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  await admin.query('UPDATE teams SET ai_limit_micro = 1000000000000'); // o teto de orçamento não atrapalha este teste
  ai = await buildTestAi(td.appUrl, td.opsUrl, { AI_EST_WEEK_MICRO: '1000', AI_EST_MEAL_MICRO: '1000' });
});
afterAll(async () => {
  await ai?.close();
  await admin?.end();
  await td?.drop();
});
beforeEach(async () => {
  await admin.query('DELETE FROM ai_requests');
  await admin.query('DELETE FROM ai_budget_periods WHERE period = $1', [period()]);
});

describe('limite por usuário', () => {
  it('o 11º pedido de week na mesma hora falha com AI_USER_LIMIT e Retry-After correto', async () => {
    const u = await newCoach(A);
    for (let i = 0; i < 10; i++) await begin(A, u);
    await admin.query(`UPDATE ai_requests SET created_at = now() - interval '50 minutes' WHERE id = (SELECT id FROM ai_requests WHERE requested_by = $1 ORDER BY id LIMIT 1)`, [u]);
    const err = await begin(A, u).catch((e) => e);
    expect(err).toMatchObject({ code: 'AI_USER_LIMIT', status: 429 });
    expect(err.retryAfterSec).toBeGreaterThanOrEqual(595); // o mais antigo sai da janela em ~10 min
    expect(err.retryAfterSec).toBeLessThanOrEqual(605);
    const rows = (await admin.query('SELECT count(*)::int AS n FROM ai_requests WHERE requested_by = $1', [u])).rows[0].n;
    expect(rows).toBe(10); // o pedido recusado não grava linha
  });
  it('Retry-After mínimo é 1 e chega ao cliente como segundos inteiros', async () => {
    const u = await newCoach(A);
    for (let i = 0; i < 10; i++) await begin(A, u);
    await admin.query(`UPDATE ai_requests SET created_at = now() - interval '59 minutes 59.9 seconds' WHERE requested_by = $1`, [u]);
    const err = await begin(A, u).catch((e) => e);
    expect(err.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(err.retryAfterSec)).toBe(true);
  });
  it('o 21º pedido de meal no dia falha; week e meal têm contagens separadas', async () => {
    const u = await newCoach(A);
    for (let i = 0; i < 20; i++) await begin(A, u, 'meal');
    await expect(begin(A, u, 'meal')).rejects.toMatchObject({ code: 'AI_USER_LIMIT' });
    await expect(begin(A, u, 'week')).resolves.toBeTruthy();
  });
  it('conta todas as linhas da janela, qualquer status', async () => {
    const u = await newCoach(A);
    for (let i = 0; i < 10; i++) {
      const r = await begin(A, u);
      if (i % 2 === 0) await ai.db.asTenant(A.tenantId, () => ai.service.settle(r.aiRequestId, { ok: false, failureCode: 'AI_BAD_REQUEST' }));
    }
    await expect(begin(A, u)).rejects.toMatchObject({ code: 'AI_USER_LIMIT' });
  });
  it('pedido fora da janela não conta', async () => {
    const u = await newCoach(A);
    for (let i = 0; i < 10; i++) await begin(A, u);
    await admin.query(`UPDATE ai_requests SET created_at = now() - interval '2 hours' WHERE requested_by = $1`, [u]);
    await expect(begin(A, u)).resolves.toBeTruthy();
  });
  it('outro usuário da mesma equipe e outra equipe não são afetados', async () => {
    const u = await newCoach(A);
    const other = await newCoach(A);
    const outsider = await newCoach(B);
    for (let i = 0; i < 10; i++) await begin(A, u);
    await expect(begin(A, u)).rejects.toMatchObject({ code: 'AI_USER_LIMIT' });
    await expect(begin(A, other)).resolves.toBeTruthy();
    await expect(begin(B, outsider)).resolves.toBeTruthy();
  });
  it('15 pedidos simultâneos do mesmo usuário: exatamente 10 passam (a trava por usuário)', async () => {
    const u = await newCoach(A);
    const rs = await Promise.allSettled(Array.from({ length: 15 }, () => begin(A, u)));
    expect(settings(rs)).toEqual({ ok: 10, limited: 5 });
    expect((await admin.query('SELECT count(*)::int AS n FROM ai_requests WHERE requested_by = $1', [u])).rows[0].n).toBe(10);
  });
  it('a recusa por limite não consome orçamento', async () => {
    const u = await newCoach(A);
    await Promise.allSettled(Array.from({ length: 14 }, () => begin(A, u)));
    const b = (await admin.query('SELECT reserved_micro FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period()])).rows[0];
    expect(BigInt(b.reserved_micro)).toBe(10_000n); // 10 reservas de 1000, nada das 4 recusadas
  });
});
