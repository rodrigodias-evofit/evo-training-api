// Critério 1 e a parte de banco do critério 15: restrições da tabela exercises.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let B: TeamSeed;

beforeAll(async () => {
  td = await createTestDatabase('catschema');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
});
afterAll(async () => {
  await admin?.end();
  await td?.drop();
});

const ins = (o: { tenant?: string | null; slug?: string; key?: string; video?: string; kind?: string; regions?: string[] } = {}) =>
  admin.query(
    `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions)
     VALUES ($1, $2, 'Nome', $3, 'squat', $4, $5, $6)`,
    [o.tenant ?? null, o.slug ?? 'ex_a', o.key ?? 'nome a', o.kind ?? 'strength', o.video ?? 'ex a execucao', o.regions ?? ['knee']],
  );

describe('tabelas de consulta', () => {
  it('17 equipamentos e 16 padrões', async () => {
    expect((await admin.query('SELECT count(*)::int AS n FROM equipment_types')).rows[0].n).toBe(17);
    expect((await admin.query('SELECT count(*)::int AS n FROM movement_patterns')).rows[0].n).toBe(16);
  });
});

describe('exercises', () => {
  it.each(['front squat & execucao', 'Agachamento execucao', 'ab execucao', 'front squat', 'front squat execucao x'])('recusa video_query %s', async (video) => {
    await expect(ins({ video })).rejects.toThrow(/exercises_video_query_check|check/);
  });
  it('recusa slug fora do formato e tipo desconhecido', async () => {
    await expect(ins({ slug: 'Slug Ruim' })).rejects.toThrow(/check/);
    await expect(ins({ slug: 'a' })).rejects.toThrow(/check/);
    await expect(ins({ kind: 'mistico' })).rejects.toThrow(/check/);
  });
  it('duas linhas base com o mesmo slug ou o mesmo name_key falham (NULLS NOT DISTINCT)', async () => {
    await ins({ slug: 'base_um', key: 'base um', video: 'base um execucao' });
    await expect(ins({ slug: 'base_um', key: 'outro' })).rejects.toThrow(/exercises_slug_uq/);
    await expect(ins({ slug: 'base_dois', key: 'base um' })).rejects.toThrow(/exercises_name_key_uq/);
  });
  it('o mesmo name_key e slug em equipes diferentes passam', async () => {
    await ins({ tenant: A.tenantId, slug: 'mesmo', key: 'mesmo nome' });
    await ins({ tenant: B.tenantId, slug: 'mesmo', key: 'mesmo nome' });
    await expect(ins({ tenant: A.tenantId, slug: 'mesmo', key: 'outro nome' })).rejects.toThrow(/exercises_slug_uq/);
  });
  it('stress_regions vazio, com valor desconhecido ou com other falha pelo CHECK; uma região válida passa', async () => {
    for (const regions of [[], ['costas'], ['other'], ['knee', 'other']]) {
      await expect(ins({ slug: `r_${regions.join('_') || 'vazio'}`, key: `r ${regions.join(' ') || 'vazio'}`, regions })).rejects.toThrow(/exercises_stress_regions_chk/);
    }
    await ins({ slug: 'r_ok', key: 'r ok', regions: ['neck'] });
  });
  it('stress_regions é obrigatório (sem valor falha)', async () => {
    await expect(
      admin.query(`INSERT INTO exercises (slug, name_pt, name_key, pattern_code, kind, video_query) VALUES ('sem_regiao', 'N', 'sem regiao', 'squat', 'strength', 'sem regiao execucao')`),
    ).rejects.toThrow(/null value|not-null/);
  });
});
