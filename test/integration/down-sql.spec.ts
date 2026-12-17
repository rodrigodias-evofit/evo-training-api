// Ensaio do down.sql (T-5 não testou). Cada teste usa um banco limpo e o script real migrate-down.mjs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createCleanDatabase, migrateDeploy, type TestDatabase } from '../support/db.js';

const root = new URL('../..', import.meta.url).pathname;
const script = `${root}scripts/migrate-down.mjs`;
const fx = (p: string) => `${root}scripts/__tests__/fixtures/down/${p}`;
let td: TestDatabase;
let c: pg.Client;

const down = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, MIGRATION_DATABASE_URL: td.adminUrl } });
const funcs = async () =>
  (await c.query("SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY 1")).rows.map((r) => r.proname as string);
const sonda = async () =>
  createHash('md5').update((await c.query("SELECT string_agg(id || ':' || label, ',' ORDER BY id) AS s FROM probe.items")).rows[0].s).digest('hex');
const applied = async () => (await c.query('SELECT migration_name FROM _prisma_migrations ORDER BY 1')).rows.map((r) => r.migration_name as string);

beforeAll(async () => {
  td = await createCleanDatabase('down');
  c = await connect(td.adminUrl);
});
afterAll(async () => {
  await c?.end();
  await td?.drop();
});

describe('down.sql', () => {
  it('0001: desce e sobe sem perder o dado de sonda', async () => {
    migrateDeploy(td.adminUrl);
    expect(await applied()).toEqual(['202701010001_s0_platform_base']);
    const before = await funcs();
    expect(before).toEqual(['app_tenant_id', 'evo_append_only_guard', 'evo_enable_tenant_rls', 'set_updated_at']);

    await c.query('CREATE SCHEMA probe; CREATE TABLE probe.items (id int PRIMARY KEY, label text NOT NULL)');
    await c.query("INSERT INTO probe.items VALUES (1,'a'),(2,'b'),(3,'c')");
    const s0 = await sonda();

    const r = down('v0.0.0');
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(await funcs()).toEqual([]); // as 4 funções somem
    expect(await applied()).toEqual([]);
    expect(await sonda()).toBe(s0);

    migrateDeploy(td.adminUrl);
    expect(await funcs()).toEqual(before); // as 4 funções voltam
    expect(await sonda()).toBe(s0);
  });

  it('descer até a etiqueta v0.1.0 não desce a própria 0001', () => {
    const r = down('v0.1.0');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('nada a descer');
  });

  it('etiqueta desconhecida para com erro', () => {
    const r = down('v9.9.9');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('etiqueta desconhecida');
  });

  it('down.sql com marca destroys-data exige --confirm-data-loss', async () => {
    const dir = fx('destroys');
    const sem = down('v0.0.0', '--migrations-dir', dir, '--map', fx('map.json'));
    expect(sem.status).toBe(1);
    expect(sem.stderr).toContain('esta volta apagaria dado de aluno');

    await c.query(
      "INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ('fake', 'x', '202701010001_a', now(), 1)",
    );
    const com = down('v0.0.0', '--migrations-dir', dir, '--map', fx('map.json'), '--confirm-data-loss');
    expect(com.status, com.stderr).toBe(0);
    expect(com.stdout).toContain('202701010001_a: desceu');
    expect((await applied()).includes('202701010001_a')).toBe(false);
  });

  it('sem down.sql o script para', () => {
    const r = down('v0.0.0', '--migrations-dir', fx('nodown'), '--map', fx('map.json'));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('sem down.sql');
  });
});
