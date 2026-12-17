// Critério 3: dois pedidos simultâneos nunca passam do limite. A reserva é um UPDATE condicional em transação.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { periodOf } from '../../src/modules/ai/domain/period.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { testPasswordHash, seedFull, type TeamSeed } from '../support/seed-full.js';
import { buildTestAi, type TestAi } from './ai-harness.js';

const EST = 150000n;
let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let ai: TestAi;
const coaches: string[] = [];
const period = () => periodOf(new Date(), 'America/Sao_Paulo');

const bigs = <T extends Record<string, unknown>>(r: T): T => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, /_micro$/.test(k) && v !== null ? BigInt(v as string) : v])) as T; // o pg devolve bigint como texto
const setLimit = (micro: bigint) => admin.query('UPDATE teams SET ai_limit_micro = $1 WHERE id = $2', [micro.toString(), A.tenantId]);
const budget = async () => { const r = (await admin.query('SELECT limit_micro, reserved_micro, spent_micro FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period()])).rows[0]; return r ? bigs(r) : undefined; };
const begin = (userId: string) => ai.db.asTenant(A.tenantId, () => ai.service.begin({ kind: 'week', requestedBy: userId, athleteId: A.athleteId }));

beforeAll(async () => {
  td = await createTestDatabase('aibudget');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  const hash = await testPasswordHash();
  for (let i = 0; i < 12; i++) {
    const id = randomUUID();
    await admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_coach) VALUES ($1, $2, $3, 'Treinador Exemplo', $4, true)`, [id, A.tenantId, `conc${i}@exemplo.test`, hash]);
    coaches.push(id);
  }
  ai = await buildTestAi(td.appUrl, td.opsUrl, { AI_EST_WEEK_MICRO: String(EST), AI_LIMIT_WEEK_PER_HOUR: '100' });
});
afterAll(async () => {
  await ai?.close();
  await admin?.end();
  await td?.drop();
});
beforeEach(async () => {
  await admin.query('DELETE FROM ai_requests WHERE period = $1', [period()]);
  await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [A.tenantId, period()]);
});

describe('reserva de orçamento com pedidos simultâneos', () => {
  it('limite para uma chamada e dez pedidos simultâneos: só um reserva, nove recebem AI_BUDGET_EXCEEDED, reserved = uma estimativa', async () => {
    await setLimit(EST);
    const results = await Promise.allSettled(coaches.slice(0, 10).map(begin));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(9);
    for (const r of refused) expect(r.reason).toMatchObject({ code: 'AI_BUDGET_EXCEEDED', status: 402 });
    expect(await budget()).toMatchObject({ limit_micro: EST, reserved_micro: EST, spent_micro: 0n });
    expect((await admin.query('SELECT count(*)::int AS n FROM ai_requests WHERE period = $1', [period()])).rows[0].n).toBe(1); // pedido recusado não deixa linha
  });
  it('limite para duas chamadas e doze pedidos: exatamente dois passam (<= e não <)', async () => {
    await setLimit(EST * 2n);
    const results = await Promise.allSettled(coaches.map(begin));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect((await budget())!.reserved_micro).toBe(EST * 2n);
  });
  it('com folga para todos, todos passam e a soma das reservas bate', async () => {
    await setLimit(EST * 100n);
    const results = await Promise.all(coaches.slice(0, 8).map(begin));
    expect(new Set(results.map((r) => r.aiRequestId)).size).toBe(8);
    expect((await budget())!.reserved_micro).toBe(EST * 8n);
  });
  it('o gasto já feito também conta: spent + reserved + estimativa <= limite', async () => {
    await setLimit(EST * 3n);
    await admin.query('INSERT INTO ai_budget_periods (tenant_id, period, limit_micro, spent_micro) VALUES ($1, $2, $3, $4)', [A.tenantId, period(), (EST * 3n).toString(), (EST * 2n).toString()]);
    const results = await Promise.allSettled(coaches.slice(0, 5).map(begin));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('pedido cuja transação desfaz não deixa reserva presa', async () => {
    await setLimit(EST * 5n);
    await expect(
      ai.db.asTenant(A.tenantId, () =>
        ai.db.transaction(async () => {
          await ai.service.begin({ kind: 'week', requestedBy: coaches[0]!, athleteId: null });
          throw new Error('falha depois da reserva');
        }),
      ),
    ).rejects.toThrow('falha depois da reserva');
    expect((await budget())?.reserved_micro ?? 0n).toBe(0n);
    expect((await admin.query('SELECT count(*)::int AS n FROM ai_requests WHERE period = $1', [period()])).rows[0].n).toBe(0);
  });
  it('equipe B não enxerga nem gasta o orçamento da A', async () => {
    await setLimit(EST);
    await begin(coaches[0]!);
    const b = await admin.query(`SELECT count(*)::int AS n FROM ai_budget_periods WHERE tenant_id <> $1 AND reserved_micro > 0 AND period = $2`, [A.tenantId, period()]);
    expect(b.rows[0].n).toBe(0);
  });
});
