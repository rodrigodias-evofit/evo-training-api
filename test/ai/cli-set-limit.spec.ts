// Critério 16: team:set-ai-limit grava no teto da equipe e no período corrente, audita e não mexe em outra equipe.
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { commands } from '../../src/cli/commands.js';
import { teamSetAiLimit } from '../../src/cli/team-set-ai-limit.js';
import { periodOf } from '../../src/modules/ai/domain/period.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from '../support/env.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplicationContext;
let A: TeamSeed;
let B: TeamSeed;
const period = periodOf(new Date(), 'America/Sao_Paulo');

beforeAll(async () => {
  td = await createTestDatabase('aicli');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  Object.assign(process.env, {
    NODE_ENV: 'test', LOG_LEVEL: 'fatal', DATABASE_URL: td.appUrl, AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY, WEB_SHARED_SECRET: TEST_WEB_SHARED_SECRET,
    MAIL_DRIVER: 'file', MAIL_DIR: newMailDir(), WEB_BASE_URL: 'http://web.exemplo.test', AI_PROVIDER: 'fake',
  });
  delete process.env.OPS_DATABASE_URL; // o comando usa o papel `app` dentro da equipe: sem OPS_DATABASE_URL ele precisa funcionar
  app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  for (const t of [A, B]) {
    await admin.query('DELETE FROM ai_budget_periods WHERE tenant_id = $1', [t.tenantId]);
    await admin.query('INSERT INTO ai_budget_periods (tenant_id, period, limit_micro, spent_micro) VALUES ($1, $2, 20000000, 123), ($1, $3, 20000000, 7)', [t.tenantId, period, '2000-01']);
  }
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

async function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const l = vi.spyOn(console, 'log').mockImplementation((m: string) => void out.push(String(m)));
  const e = vi.spyOn(console, 'error').mockImplementation((m: string) => void err.push(String(m)));
  try {
    return { code: await teamSetAiLimit.run(args, app), out, err };
  } finally {
    l.mockRestore();
    e.mockRestore();
  }
}
const limitOf = async (t: TeamSeed) => BigInt((await admin.query('SELECT ai_limit_micro FROM teams WHERE id = $1', [t.tenantId])).rows[0].ai_limit_micro as string);
const periodRow = async (t: TeamSeed, p: string) => {
  const r = (await admin.query('SELECT limit_micro, spent_micro FROM ai_budget_periods WHERE tenant_id = $1 AND period = $2', [t.tenantId, p])).rows[0];
  return { limit_micro: BigInt(r.limit_micro), spent_micro: BigInt(r.spent_micro) };
};

describe('team:set-ai-limit', () => {
  it('está na lista de comandos e usa o papel app (nunca evo_ops)', () => {
    expect(commands.map((c) => c.name)).toContain('team:set-ai-limit');
    expect(teamSetAiLimit.role).toBe('app');
  });
  it('--usd 25.5 grava 25500000 na equipe e no período corrente, sem tocar o gasto nem outros períodos nem outra equipe', async () => {
    const r = await run(['--team', A.tenantId, '--usd', '25.5']);
    expect(r.code, r.err.join('\n')).toBe(0);
    expect(await limitOf(A)).toBe(25_500_000n);
    expect(await periodRow(A, period)).toEqual({ limit_micro: 25_500_000n, spent_micro: 123n });
    expect(await periodRow(A, '2000-01')).toEqual({ limit_micro: 20_000_000n, spent_micro: 7n }); // mês antigo não muda
    expect(await limitOf(B)).toBe(20_000_000n);
    expect(await periodRow(B, period)).toEqual({ limit_micro: 20_000_000n, spent_micro: 123n });
  });
  it('grava team.update com ator operator e meta fechada', async () => {
    const a = await admin.query(`SELECT actor_kind, actor_user_id, meta, object_id FROM audit_log WHERE tenant_id = $1 AND action = 'team.update' ORDER BY id DESC LIMIT 1`, [A.tenantId]);
    expect(a.rows[0]).toMatchObject({ actor_kind: 'operator', actor_user_id: null, meta: { fields: ['ai_limit_micro'] } });
    const other = await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND action = 'team.update'`, [B.tenantId]);
    expect(other.rows[0].n).toBe(0);
  });
  it('arredonda para o micro mais próximo e aceita 0 e 10000', async () => {
    expect((await run(['--team', A.tenantId, '--usd', '0.0000004'])).code).toBe(0);
    expect(await limitOf(A)).toBe(0n);
    expect((await run(['--team', A.tenantId, '--usd', '10000'])).code).toBe(0);
    expect(await limitOf(A)).toBe(10_000_000_000n);
  });
  it.each([['--usd=-5'], ['--usd=10001'], ['--usd=abc'], ['--usd='], ['--usd=1e3']])('recusa valor inválido %s sem mudar nada', async (flag) => {
    const before = await limitOf(A);
    const r = await run(['--team', A.tenantId, flag]);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toContain('Uso:');
    expect(await limitOf(A)).toBe(before);
  });
  it('recusa --usd negativo escrito com espaço', async () => {
    const before = await limitOf(A);
    expect((await run(['--team', A.tenantId, '--usd', '-5'])).code).toBe(2);
    expect(await limitOf(A)).toBe(before);
  });
  it('equipe inexistente: mensagem, código 1 e nenhuma equipe alterada', async () => {
    const a = await limitOf(A);
    const b = await limitOf(B);
    const r = await run(['--team', '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', '--usd', '5']);
    expect(r.code).toBe(1);
    expect(r.err).toEqual(['Equipe não encontrada.']);
    expect([await limitOf(A), await limitOf(B)]).toEqual([a, b]);
  });
  it('código de equipe que não é uuid e opção faltando: uso e código 2', async () => {
    expect((await run(['--team', 'x', '--usd', '5'])).code).toBe(2);
    expect((await run(['--usd', '5'])).code).toBe(2);
    expect((await run(['--team', A.tenantId])).code).toBe(2);
    expect((await run(['--team', A.tenantId, '--usd', '5', '--nome', 'x'])).code).toBe(2);
  });
  it('a saída não mostra segredo', async () => {
    const r = await run(['--team', A.tenantId, '--usd', '30']);
    const text = [...r.out, ...r.err].join('\n');
    expect(text).not.toContain(TEST_AUTH_HMAC_KEY);
    expect(text).not.toContain(TEST_WEB_SHARED_SECRET);
    expect(text).not.toContain(td.appUrl);
  });
});
