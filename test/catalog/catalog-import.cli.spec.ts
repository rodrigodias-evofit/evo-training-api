/* eslint-disable @typescript-eslint/no-explicit-any -- arquivo de teste montado em memória */
// Critério 3 (importação): idempotência, arquivo com erro, o que a equipe criou e o papel evo_ops.
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { catalogImport } from '../../src/cli/catalog-import.js';
import { commands } from '../../src/cli/commands.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from '../support/env.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

const root = new URL('../..', import.meta.url).pathname;
const SEED = `${root}prisma/seed/catalog.v1.json`;
let td: TestDatabase;
let admin: pg.Client;
let app: INestApplicationContext;
let A: TeamSeed;
const dir = mkdtempSync(join(tmpdir(), 'evo-catalog-'));

beforeAll(async () => {
  td = await createTestDatabase('catimport');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  Object.assign(process.env, {
    NODE_ENV: 'test', LOG_LEVEL: 'fatal', DATABASE_URL: td.appUrl, OPS_DATABASE_URL: td.opsUrl, AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY,
    WEB_SHARED_SECRET: TEST_WEB_SHARED_SECRET, MAIL_DRIVER: 'file', MAIL_DIR: dir, WEB_BASE_URL: 'http://web.exemplo.test', AI_PROVIDER: 'fake',
  });
  app = await NestFactory.createApplicationContext(AppModule, { logger: false });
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
    return { code: await catalogImport.run(args, app), out, err };
  } finally {
    l.mockRestore();
    e.mockRestore();
  }
}
const baseCount = async () => (await admin.query('SELECT count(*)::int AS n FROM exercises WHERE tenant_id IS NULL')).rows[0].n as number;
const withFile = (mutate: (f: any) => void) => {
  const f = JSON.parse(readFileSync(SEED, 'utf8'));
  mutate(f);
  const p = join(dir, `c${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(p, JSON.stringify(f));
  return p;
};

describe('catalog:import', () => {
  it('está na lista de comandos e usa o papel ops', () => {
    expect(commands.find((c) => c.name === 'catalog:import')?.role).toBe('ops');
  });
  it('um arquivo com erro não grava nada, lista os problemas e sai com 2', async () => {
    const p = withFile((f) => { f.exercises[5].pattern = 'voo'; f.exercises[7].substitute = f.exercises[7].slug; });
    const r = await run([p]);
    expect(r.code).toBe(2);
    expect(r.err.join('\n')).toMatch(/padrão/);
    expect(r.err.join('\n')).toMatch(/próprio exercício/);
    expect(await baseCount()).toBe(0);
    expect((await run([])).code).toBe(2);
    expect((await run([join(dir, 'nao-existe.json')])).code).toBe(2);
  });
  it('cria 120 linhas, 120 substituídos e a segunda execução não muda nada', async () => {
    const first = await run([SEED]);
    expect(first.code).toBe(0);
    expect(first.out).toEqual(['Criados: 120 · Atualizados: 0 · Arquivados: 0 · Iguais: 0']);
    expect(await baseCount()).toBe(120);
    expect((await admin.query('SELECT count(*)::int AS n FROM exercise_substitutes WHERE tenant_id IS NULL')).rows[0].n).toBe(
      (await admin.query(`SELECT count(DISTINCT exercise_id)::int AS n FROM exercise_equipment WHERE tenant_id IS NULL`)).rows[0].n,
    );
    const before = (await admin.query('SELECT id, slug, created_at FROM exercises WHERE tenant_id IS NULL ORDER BY slug')).rows;
    const second = await run([SEED]);
    expect(second.out).toEqual(['Criados: 0 · Atualizados: 0 · Arquivados: 0 · Iguais: 120']);
    expect((await admin.query('SELECT id, slug, created_at FROM exercises WHERE tenant_id IS NULL ORDER BY slug')).rows).toEqual(before);
  });
  it('não apaga nem altera o que a equipe criou, e a base nova convive com um nome igual da equipe', async () => {
    const teamBefore = (await admin.query('SELECT id, name_pt FROM exercises WHERE tenant_id = $1 ORDER BY id', [A.tenantId])).rows;
    expect(teamBefore).toHaveLength(2);
    await run([SEED]);
    expect((await admin.query('SELECT id, name_pt FROM exercises WHERE tenant_id = $1 ORDER BY id', [A.tenantId])).rows).toEqual(teamBefore);
    expect((await admin.query('SELECT 1 FROM exercise_substitutes WHERE tenant_id = $1', [A.tenantId])).rowCount).toBe(1);
  });
  it('arquivado: true preenche archived_at e false limpa; mudança de campo conta como atualizado', async () => {
    const p = withFile((f) => { f.exercises[0].archived = true; f.exercises[1].namePt = 'Agachamento frontal revisado'; f.exercises[2].equipment = ['barbell', 'rack']; f.exercises[2].stressRegions = ['knee']; });
    const r = await run([p]);
    expect(r.out).toEqual(['Criados: 0 · Atualizados: 2 · Arquivados: 1 · Iguais: 117']);
    const row = (await admin.query(`SELECT archived_at, name_pt FROM exercises WHERE tenant_id IS NULL AND slug IN ('back_squat','front_squat') ORDER BY slug`)).rows;
    expect(row[0].archived_at).not.toBeNull(); // back_squat
    expect(row[1].archived_at).toBeNull(); // front_squat
    expect((await admin.query(`SELECT name_pt FROM exercises WHERE slug = 'front_squat'`)).rows[0].name_pt).toBe('Agachamento frontal revisado');
    expect((await admin.query(`SELECT equipment_code FROM exercise_equipment WHERE exercise_id = (SELECT id FROM exercises WHERE slug = 'overhead_squat' AND tenant_id IS NULL) ORDER BY 1`)).rows.map((x) => x.equipment_code)).toEqual(['barbell', 'rack']);
    // voltar ao arquivo original limpa o arquivamento e restaura o resto
    expect((await run([SEED])).out).toEqual(['Criados: 0 · Atualizados: 3 · Arquivados: 0 · Iguais: 117']);
    expect((await admin.query(`SELECT archived_at FROM exercises WHERE slug = 'back_squat' AND tenant_id IS NULL`)).rows[0].archived_at).toBeNull();
  });
  it('muda o substituto de um item sem mudar o resto', async () => {
    const p = withFile((f) => { f.exercises.find((e: any) => e.slug === 'back_squat').substitute = 'air_squat'; });
    expect((await run([p])).out).toEqual(['Criados: 0 · Atualizados: 1 · Arquivados: 0 · Iguais: 119']);
    expect((await admin.query(`SELECT s.slug FROM exercise_substitutes es JOIN exercises e ON e.id = es.exercise_id JOIN exercises s ON s.id = es.substitute_id WHERE e.slug = 'back_squat' AND e.tenant_id IS NULL`)).rows[0].slug).toBe('air_squat');
    await run([SEED]);
  });
  it('uma falha no meio desfaz tudo (troca de nomes entre dois itens: o banco barra o primeiro)', async () => {
    const before = (await admin.query(`SELECT slug, name_pt, archived_at FROM exercises WHERE tenant_id IS NULL ORDER BY slug`)).rows;
    const p = withFile((f) => {
      f.exercises[0].archived = true;
      [f.exercises[3].namePt, f.exercises[4].namePt] = [f.exercises[4].namePt, f.exercises[3].namePt];
    });
    const r = await run([p]);
    expect(r.code).toBe(1);
    expect(r.err.join('\n')).toMatch(/nada foi gravado/);
    expect((await admin.query(`SELECT slug, name_pt, archived_at FROM exercises WHERE tenant_id IS NULL ORDER BY slug`)).rows).toEqual(before);
  });
  it('o papel evo_ops não grava linha de equipe (a política barra)', async () => {
    const ops = await connect(td.opsUrl);
    try {
      await expect(ops.query(
        `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions) VALUES ($1, 'x_ops', 'x', 'x ops', 'squat', 'strength', 'x ops execucao', ARRAY['knee'])`,
        [A.tenantId],
      )).rejects.toThrow(/row-level security/);
    } finally {
      await ops.end();
    }
  });
});
