// TP-1: o pool de 2 conexões e os tempos de espera.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../support/db.js';
import { makeDb } from '../support/tenant-db.js';

let td: TestDatabase;
let ctx: ReturnType<typeof makeDb>;
const tenant = randomUUID();

beforeAll(async () => {
  td = await createTestDatabase('pool');
  ctx = makeDb(td.appUrl, 2);
});
afterAll(async () => {
  await ctx?.prisma.onModuleDestroy();
  await td?.drop();
});

/** Prende `n` transações abertas. Devolve uma função que solta todas e espera terminarem. */
async function hold(n: number): Promise<() => Promise<void>> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let ready = 0;
  let onReady!: () => void;
  const allReady = new Promise<void>((r) => (onReady = r));
  const jobs = Array.from({ length: n }, () =>
    ctx.db.asTenant(tenant, () =>
      ctx.db.transaction(async () => {
        await ctx.db.client().$queryRaw`SELECT 1`;
        if (++ready === n) onReady();
        await gate;
      }),
    ),
  );
  await allReady;
  return async () => {
    release();
    await Promise.all(jobs);
  };
}

describe('pool de 2 com duas transações presas', () => {
  it('o terceiro Db.transaction falha em 2 s ± 0,5 (maxWait)', async () => {
    const free = await hold(2);
    const t0 = Date.now();
    await expect(ctx.db.asTenant(tenant, () => ctx.db.transaction(async () => 1))).rejects.toThrow();
    const ms = Date.now() - t0;
    await free();
    expect(ms).toBeGreaterThanOrEqual(1500);
    expect(ms).toBeLessThanOrEqual(2500);
  });

  it('uma consulta direta por prisma.raw falha em 5 s ± 1 (connectionTimeoutMillis)', async () => {
    const free = await hold(2);
    const t0 = Date.now();
    await expect(ctx.prisma.raw.$queryRaw`SELECT 1`).rejects.toThrow();
    const ms = Date.now() - t0;
    await free();
    expect(ms).toBeGreaterThanOrEqual(4000);
    expect(ms).toBeLessThanOrEqual(6000);
  });
});
