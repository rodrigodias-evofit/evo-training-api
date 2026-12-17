import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertNoOpenTx, OpenTxDuringExternalCall } from '../../src/platform/tenancy/index.js';
import { createTestDatabase, type TestDatabase } from '../support/db.js';
import { makeDb } from '../support/tenant-db.js';

let td: TestDatabase;
let ctx: ReturnType<typeof makeDb>;
const tenant = randomUUID();

beforeAll(async () => {
  td = await createTestDatabase('opentx');
  ctx = makeDb(td.appUrl, 2);
});
afterAll(async () => {
  await ctx?.prisma.onModuleDestroy();
  await td?.drop();
});

describe('assertNoOpenTx (TP-18)', () => {
  it('dentro de Db.transaction, em teste, lança OpenTxDuringExternalCall', async () => {
    await ctx.db.asTenant(tenant, () =>
      ctx.db.transaction(async () => {
        expect(() => assertNoOpenTx('test')).toThrow(OpenTxDuringExternalCall);
      }),
    );
  });
  it('fora da transação não lança', async () => {
    expect(() => assertNoOpenTx('test')).not.toThrow();
    await ctx.db.asTenant(tenant, async () => {
      expect(() => assertNoOpenTx('test')).not.toThrow(); // contexto de equipe, mas sem transação
    });
  });
  it('em produção não lança e avisa', async () => {
    const warn = vi.fn();
    await ctx.db.asTenant(tenant, () =>
      ctx.db.transaction(async () => {
        expect(() => assertNoOpenTx('production', warn)).not.toThrow();
      }),
    );
    expect(warn).toHaveBeenCalledWith('TX_OPEN_DURING_EXTERNAL_CALL');
  });
  it('em produção, fora da transação, não avisa', () => {
    const warn = vi.fn();
    assertNoOpenTx('production', warn);
    expect(warn).not.toHaveBeenCalled();
  });
});
