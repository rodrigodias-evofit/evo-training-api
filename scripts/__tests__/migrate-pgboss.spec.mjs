import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { connect, createCleanDatabase } from '../../test/support/db.ts';
import { migratePgBoss } from './../lib/pgboss-migrate.mjs';
import { QUEUES } from '../../src/platform/queue/queues.ts';

const root = new URL('../..', import.meta.url).pathname;
const script = readFileSync(`${root}scripts/migrate-pgboss.mjs`, 'utf8');
const lib = readFileSync(`${root}scripts/lib/pgboss-migrate.mjs`, 'utf8');

describe('migrate-pgboss', () => {
  it('usa só MIGRATION_DATABASE_URL (nenhuma variável antiga)', () => {
    expect(script).toContain('MIGRATION_DATABASE_URL');
    expect(script + lib).not.toContain('DATABASE_URL_MIGRATOR');
    expect(script + lib).not.toMatch(/process\.env\.DATABASE_URL\b/);
  });
  it('sem a variável, recusa e sai com código 1', () => {
    const env = { ...process.env };
    delete env.MIGRATION_DATABASE_URL;
    const r = spawnSync(process.execPath, [`${root}scripts/migrate-pgboss.mjs`], { env, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('MIGRATION_DATABASE_URL ausente');
  });
  it('dá ao papel app só permissão de dados, nunca de criar tabela', () => {
    expect(lib).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO app');
    expect(lib).not.toMatch(/GRANT (ALL|CREATE)/i);
  });
});

describe('migrate-pgboss no banco de teste', () => {
  let td;
  afterAll(async () => { await td?.drop(); });
  it('roda duas vezes sem erro, cria todas as filas e o papel app lê e grava os trabalhos', async () => {
    td = await createCleanDatabase('pgboss');
    await migratePgBoss(td.adminUrl, QUEUES);
    await migratePgBoss(td.adminUrl, QUEUES);
    const admin = await connect(td.adminUrl);
    const app = await connect(td.appUrl);
    try {
      const q = (await admin.query('SELECT name FROM pgboss.queue ORDER BY name')).rows.map((r) => r.name);
      expect(q).toEqual(Object.keys(QUEUES).sort());
      await app.query('SELECT count(*) FROM pgboss.job');
      await expect(app.query('CREATE TABLE pgboss.intruso (id int)')).rejects.toThrow();
    } finally {
      await admin.end();
      await app.end();
    }
  });
});
