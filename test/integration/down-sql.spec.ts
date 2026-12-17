// Ensaio do down.sql (T-5 não testou). Cada teste usa um banco limpo e o script real migrate-down.mjs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

const base4 = ['app_tenant_id', 'evo_append_only_guard', 'evo_enable_tenant_rls', 'set_updated_at'];
const fn9 = ['exercise_child_tenant_guard', 'exercise_substitute_ref_guard'];
const fn21 = ['wod_children_guard', 'wods_guard'];
const ids4 = ['audit_log_guard', 'gate_active_tenants', 'gate_user_by_email', 'users_adult_check'];
const tables = async () =>
  (await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")).rows.map((r) => r.table_name as string);
const tables4 = ['audit_log', 'consent_texts', 'login_throttle', 'sessions', 'teams', 'terms_acceptances', 'users'];
const tables5 = ['idempotency_keys', 'invites', 'password_resets'];
const tables6 = ['athlete_links'];
const tables9 = ['equipment_types', 'exercise_equipment', 'exercise_substitutes', 'exercises', 'movement_patterns'];
const tables21 = ['cohort_members', 'cohorts', 'wod_blocks', 'wod_movements', 'wod_results', 'wods'];
const M21 = '202701010021_s5_wods_core';

describe('down.sql', () => {
  it('0001: desce e sobe sem perder o dado de sonda', async () => {
    migrateDeploy(td.adminUrl);
    expect(await applied()).toEqual(['202701010001_s0_platform_base', '202701010004_s1_identity_core', '202701010005_s1_teams_invites', '202701010006_s1_access_links', '202701010009_s2_catalog_core', M21]);
    const before = await funcs();
    expect(before).toEqual([...base4, ...ids4, ...fn9, ...fn21].sort());

    await c.query('CREATE SCHEMA probe; CREATE TABLE probe.items (id int PRIMARY KEY, label text NOT NULL)');
    await c.query("INSERT INTO probe.items VALUES (1,'a'),(2,'b'),(3,'c')");
    const s0 = await sonda();

    expect(await tables()).toEqual(['_prisma_migrations', ...tables4, ...tables5, ...tables6, ...tables9, ...tables21].sort());
    // dado de sonda na 0004: uma equipe e um usuário
    await c.query(`INSERT INTO teams (id, name, name_key) VALUES ('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 'Equipe Sonda', 'equipe sonda')`);
    await c.query(`INSERT INTO users (tenant_id, email, name, is_coach) VALUES ('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 'sonda@exemplo.test', 'Sonda', true)`);

    await c.query(`INSERT INTO invites (tenant_id, email, is_coach, token_hash, expires_at) VALUES ('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 'convite-sonda@exemplo.test', true, '\\x01', now() + interval '1 day')`);

    // descer até v0.1.0 exige confirmar a perda de dado e mantém a 0001
    const semConfirmar = down('v0.1.0');
    expect(semConfirmar.status).toBe(1);
    expect(semConfirmar.stderr).toContain('esta volta apagaria dado de aluno');
    const parcial = down('v0.1.0', '--confirm-data-loss');
    expect(parcial.status, parcial.stderr + parcial.stdout).toBe(0);
    expect(await funcs()).toEqual(base4); // as 4 funções da 0001 seguem
    expect(await tables()).toEqual(['_prisma_migrations']); // as 7 tabelas da 0004 e as 3 da 0005 e a da 0006 saíram
    expect(await applied()).toEqual(['202701010001_s0_platform_base']);

    // volta a subir a 0004, a 0005 e a 0006 e confirma que tudo volta
    migrateDeploy(td.adminUrl);
    expect(await tables()).toEqual(['_prisma_migrations', ...tables4, ...tables5, ...tables6, ...tables9, ...tables21].sort());
    expect(await funcs()).toEqual([...base4, ...ids4, ...fn9, ...fn21].sort());

    const r = down('v0.0.0', '--confirm-data-loss');
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(await funcs()).toEqual([]); // todas as funções somem
    expect(await applied()).toEqual([]);
    expect(await sonda()).toBe(s0);

    migrateDeploy(td.adminUrl);
    expect(await funcs()).toEqual(before); // as funções voltam
    expect(await sonda()).toBe(s0);
  });

  it('a 0021 leva a marca destroys-data e descer até a etiqueta v0.3.0 desfaz só ela; a subida a devolve', async () => {
    const first = readFileSync(`${root}prisma/migrations/${M21}/down.sql`, 'utf8').split('\n')[0];
    expect(first).toBe('-- evo:destroys-data');
    const sem = down('v0.3.0');
    expect(sem.status).toBe(1);
    expect(sem.stderr).toContain('esta volta apagaria dado de aluno');
    const r = down('v0.3.0', '--confirm-data-loss');
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(await applied()).toEqual(['202701010001_s0_platform_base', '202701010004_s1_identity_core', '202701010005_s1_teams_invites', '202701010006_s1_access_links', '202701010009_s2_catalog_core']);
    expect(await tables()).toEqual(['_prisma_migrations', ...tables4, ...tables5, ...tables6, ...tables9].sort());
    expect(await funcs()).toEqual([...base4, ...ids4, ...fn9].sort());
    migrateDeploy(td.adminUrl);
    expect(await tables()).toEqual(['_prisma_migrations', ...tables4, ...tables5, ...tables6, ...tables9, ...tables21].sort());
    expect(await funcs()).toEqual([...base4, ...ids4, ...fn9, ...fn21].sort());
  });

  it('descer até a etiqueta v0.2.0 desfaz a 0021 e a 0009 (catálogo) e a subida as devolve', async () => {
    const sem = down('v0.2.0');
    expect(sem.status).toBe(1);
    expect(sem.stderr).toContain('esta volta apagaria dado de aluno');
    const r = down('v0.2.0', '--confirm-data-loss');
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(r.stdout.indexOf(`${M21}: desceu`)).toBeLessThan(r.stdout.indexOf('202701010009_s2_catalog_core: desceu'));
    expect(await applied()).toEqual(['202701010001_s0_platform_base', '202701010004_s1_identity_core', '202701010005_s1_teams_invites', '202701010006_s1_access_links']);
    expect(await tables()).toEqual(['_prisma_migrations', ...tables4, ...tables5, ...tables6].sort());
    expect(await funcs()).toEqual([...base4, ...ids4].sort());
    migrateDeploy(td.adminUrl);
    expect(await tables()).toEqual(['_prisma_migrations', ...tables4, ...tables5, ...tables6, ...tables9, ...tables21].sort());
    expect(await funcs()).toEqual([...base4, ...ids4, ...fn9, ...fn21].sort());
  });

  it('descer até a etiqueta v0.1.0 desce a 0006, a 0005 e a 0004, em ordem inversa, e não a própria 0001', async () => {
    const r = down('v0.1.0', '--confirm-data-loss');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.indexOf('202701010006_s1_access_links: desceu')).toBeGreaterThanOrEqual(0);
    expect(r.stdout.indexOf('202701010006_s1_access_links: desceu')).toBeLessThan(r.stdout.indexOf('202701010005_s1_teams_invites: desceu'));
    expect(r.stdout.indexOf('202701010005_s1_teams_invites: desceu')).toBeGreaterThanOrEqual(0);
    expect(r.stdout.indexOf('202701010005_s1_teams_invites: desceu')).toBeLessThan(r.stdout.indexOf('202701010004_s1_identity_core: desceu'));
    expect(await applied()).toEqual(['202701010001_s0_platform_base']);
    const again = down('v0.1.0', '--confirm-data-loss');
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('nada a descer');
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
