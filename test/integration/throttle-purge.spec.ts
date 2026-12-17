// Critério 4b (limpeza): throttle:purge apaga só as linhas com mais de 7 dias sem bloqueio vigente.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { commands } from '../../src/cli/commands.js';
import { throttlePurge } from '../../src/cli/throttle-purge.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { makeDb } from '../support/tenant-db.js';

let td: TestDatabase;
let admin: pg.Client;
let ctx: ReturnType<typeof makeDb>;
beforeAll(async () => {
  td = await createTestDatabase('purge');
  admin = await connect(td.adminUrl);
  ctx = makeDb(td.appUrl, 3, td.opsUrl);
});
afterAll(async () => {
  await ctx?.prisma.onModuleDestroy();
  await admin?.end();
  await td?.drop();
});

describe('throttle:purge', () => {
  it('apaga só a linha de 8 dias sem bloqueio; mantém a de 2 dias e a de 8 dias ainda travada', async () => {
    await admin.query(`INSERT INTO login_throttle (email_hmac, failures, locked_until, updated_at) VALUES
      ('\\x01', 2, NULL, now() - interval '8 days'),
      ('\\x02', 2, NULL, now() - interval '2 days'),
      ('\\x03', 5, now() + interval '10 minutes', now() - interval '8 days')`);
    expect(await throttlePurge(ctx.db)).toBe(1);
    const left = await admin.query(`SELECT encode(email_hmac, 'hex') AS k FROM login_throttle ORDER BY 1`);
    expect(left.rows.map((r) => r.k)).toEqual(['02', '03']);
  });

  it('o comando imprime "Apagou N linhas."', async () => {
    await admin.query(`INSERT INTO login_throttle (email_hmac, failures, updated_at) VALUES ('\\x04', 1, now() - interval '9 days')`);
    const out: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((m: string) => void out.push(m));
    try {
      const code = await commands.find((c) => c.name === 'throttle:purge')!.run([], { get: () => ctx.db } as never);
      expect(code).toBe(0);
    } finally {
      log.mockRestore();
    }
    expect(out).toEqual(['Apagou 1 linhas.']);
  });

  it('o papel app não consegue apagar login_throttle', async () => {
    const c = await connect(td.appUrl);
    try {
      await expect(c.query('DELETE FROM login_throttle')).rejects.toThrow(/permission denied/);
    } finally {
      await c.end();
    }
  });
});
