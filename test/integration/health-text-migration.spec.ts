// Migrações 031 e 032 com dado: texto puro antigo, trava da 032, `health:encrypt-backfill`, conferência, apagamento do texto puro,
// e a volta (descida da 032, `health:decrypt-rollback`, descida da 031). Banco de teste próprio; pessoas fictícias.
import type { INestApplication } from '@nestjs/common';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { commands } from '../../src/cli/commands.js';
import { decryptRollback, encryptBackfill } from '../../src/cli/health-text.js';
import { createTestApp } from '../support/app.js';
import { connect, createTestDatabase, migrateDeploy, type TestDatabase } from '../support/db.js';
import { openHealth } from '../support/health-text.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

const root = new URL('../..', import.meta.url).pathname;
const M032 = '202701010032_s6_health_text_drop';
let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
let dir: string;

beforeAll(async () => {
  td = await createTestDatabase('healthmig');
  admin = await connect(td.adminUrl);
  dir = mkdtempSync(join(tmpdir(), 'evo-healthmig-'));
  writeFileSync(join(dir, 'map.json'), JSON.stringify({ 'v-032': '202701010032', 'v-031': '202701010031', 'v-028': '202701010028' }));
  // A descida da 033 (aviso versão 2) recusa apagar a versão 2 quando já há aceite gravado: é a prova de aceite.
  // Este teste cuida só do texto de saúde, então desce a 033 antes da semente; a semente aceita a versão 1, e a
  // subida no fim do teste aplica a 033 de novo.
  down('v-032', '--confirm-data-loss'); // passa pela 034, que apaga o descanso prescrito
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** Desce até a etiqueta do mapa de teste com o script real (o mesmo do roteiro de volta). */
const down = (tag: string, ...extra: string[]) => {
  const r = spawnSync(process.execPath, [`${root}scripts/migrate-down.mjs`, tag, '--map', join(dir, 'map.json'), '--target-db', td.name, ...extra], {
    cwd: root, encoding: 'utf8', env: { ...process.env, MIGRATION_DATABASE_URL: td.adminUrl },
  });
  expect(r.status, r.stderr + r.stdout).toBe(0);
};
/** O passo 3 do roteiro (docs/rollback.md, seção 11): marca a tentativa falha da 032 como desfeita, com o comando real do Prisma. */
const resolveRolledBack = () =>
  execFileSync(process.execPath, [join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'resolve', '--rolled-back', M032], {
    cwd: root, env: { ...process.env, MIGRATION_DATABASE_URL: td.adminUrl }, stdio: 'pipe',
  });
const columns = async (table: string) =>
  (await admin.query('SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY 1', ['public', table])).rows.map((r) => r.column_name);
const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    return await fn();
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
};

/** Dado "de antes": texto puro e nenhum valor cifrado, como no banco que ainda não passou pela 031. */
async function legacyRows(): Promise<void> {
  for (const t of [A, B]) {
    await admin.query('UPDATE pain_alerts SET note_enc = NULL, note = $2 WHERE id = $1', [t.ids.painAlertId, `dor antiga ${t.name}`]);
    await admin.query('UPDATE workout_sessions SET note_enc = NULL, note = $2 WHERE id = $1', [t.ids.workoutSessionId, `sessão antiga ${t.name}`]);
    await admin.query('UPDATE meals SET description_enc = NULL, description = $2 WHERE id = $1', [t.ids.mealId, `refeição antiga ${t.name}`]);
    await admin.query(`UPDATE meal_analyses SET foods_enc = NULL, foods = '[{"name": "Arroz", "kcal": 300, "portion": "1 prato"}]' WHERE id = $1`, [t.ids.mealAnalysisId]);
    await admin.query(`INSERT INTO injuries (tenant_id, athlete_id, region, note, status, started_on, recorded_by) VALUES ($1, $2, 'ankle_foot', $3, 'active', '2026-01-05', $4)`, [
      t.tenantId, t.athleteId, `lesão antiga ${t.name}`, t.coachId,
    ]);
  }
}

describe('migrações 031 e 032 com dado', () => {
  it('banco no fim: só as colunas cifradas existem', async () => {
    expect(await columns('injuries')).toContain('note_enc');
    expect(await columns('injuries')).not.toContain('note');
    expect(await columns('meals')).not.toContain('description');
    expect(await columns('meal_analyses')).not.toContain('foods');
  });

  it('com texto puro sem cifra, a 032 para antes de apagar; o backfill cifra e confere; a 032 passa; o texto abre igual', async () => {
    down('v-031', '--confirm-data-loss'); // passa pela 034, que apaga o descanso prescrito
    expect(await columns('pain_alerts')).toEqual(expect.arrayContaining(['note', 'note_enc']));
    await legacyRows();

    let failure = '';
    try {
      migrateDeploy(td.adminUrl);
    } catch (e) {
      const x = e as { stderr?: Buffer; stdout?: Buffer };
      failure = `${x.stdout ?? ''}${x.stderr ?? ''}${String(e)}`;
    }
    expect(failure).toContain('HEALTH_TEXT_NOT_ENCRYPTED');
    expect(await columns('pain_alerts')).toContain('note'); // nada foi apagado
    resolveRolledBack();

    const first = await encryptBackfill(app);
    expect(first).toMatchObject({ plainColumns: true, bad: 0 });
    expect(first.encrypted).toBe(10); // 5 campos x 2 equipes
    expect(await encryptBackfill(app)).toMatchObject({ encrypted: 0, bad: 0 }); // rodar de novo é inofensivo

    // A conferência pega valor trocado: cópia de outra linha não abre.
    await admin.query('UPDATE pain_alerts SET note_enc = (SELECT note_enc FROM workout_sessions WHERE id = $1) WHERE id = $2', [A.ids.workoutSessionId, A.ids.painAlertId]);
    const cmd = commands.find((c) => c.name === 'health:encrypt-backfill')!;
    expect(cmd.role).toBe('app');
    expect(await quiet(() => cmd.run([], app))).toBe(1);
    await admin.query('UPDATE pain_alerts SET note_enc = NULL WHERE id = $1', [A.ids.painAlertId]);
    expect(await quiet(() => cmd.run([], app))).toBe(0);

    migrateDeploy(td.adminUrl);
    expect(await columns('pain_alerts')).not.toContain('note');
    for (const t of [A, B]) {
      const p = (await admin.query('SELECT note_enc FROM pain_alerts WHERE id = $1', [t.ids.painAlertId])).rows[0].note_enc;
      expect(openHealth('pain_alerts', t.tenantId, t.ids.painAlertId!, p)).toBe(`dor antiga ${t.name}`);
      const m = (await admin.query('SELECT description_enc FROM meals WHERE id = $1', [t.ids.mealId])).rows[0].description_enc;
      expect(openHealth('meals', t.tenantId, t.ids.mealId!, m)).toBe(`refeição antiga ${t.name}`);
      const f = (await admin.query('SELECT foods_enc FROM meal_analyses WHERE id = $1', [t.ids.mealAnalysisId])).rows[0].foods_enc;
      expect(JSON.parse(openHealth('meal_analyses', t.tenantId, t.ids.mealAnalysisId!, f)!)).toEqual([{ name: 'Arroz', kcal: 300, portion: '1 prato' }]);
      const i = (await admin.query("SELECT id, note_enc FROM injuries WHERE athlete_id = $1 AND region = 'ankle_foot'", [t.athleteId])).rows[0];
      expect(openHealth('injuries', t.tenantId, i.id, i.note_enc)).toBe(`lesão antiga ${t.name}`);
    }
    // Depois da 032, o comando diz que não há o que cifrar e sai com 0.
    expect(await encryptBackfill(app)).toMatchObject({ plainColumns: false, encrypted: 0 });
  });

  it('volta: desce a 032, devolve o texto ao texto puro (só com --confirm), desce a 031 sem perder texto; sobe de novo', async () => {
    down('v-031', '--confirm-data-loss'); // passa pela 034, que apaga o descanso prescrito
    const cmd = commands.find((c) => c.name === 'health:decrypt-rollback')!;
    expect(await quiet(() => cmd.run([], app))).toBe(1); // sem --confirm não grava
    expect(Number((await admin.query('SELECT count(*) AS n FROM pain_alerts WHERE note IS NOT NULL')).rows[0].n)).toBe(0);
    expect(await decryptRollback(app, true)).toMatchObject({ plainColumns: true, failed: 0 });
    expect((await admin.query('SELECT note FROM pain_alerts WHERE id = $1', [A.ids.painAlertId])).rows[0].note).toBe(`dor antiga ${A.name}`);

    down('v-028', '--confirm-data-loss');
    expect(await columns('pain_alerts')).not.toContain('note_enc');
    expect((await admin.query('SELECT description FROM meals WHERE id = $1', [B.ids.mealId])).rows[0].description).toBe(`refeição antiga ${B.name}`);
    expect((await admin.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'meals' AND column_name = 'description'")).rows[0].is_nullable).toBe('NO');
    expect((await admin.query('SELECT foods FROM meal_analyses WHERE id = $1', [A.ids.mealAnalysisId])).rows[0].foods).toEqual([{ name: 'Arroz', kcal: 300, portion: '1 prato' }]);

    // Subir de novo: a 031 entra, a 032 para (texto puro sem cifra); backfill; a 032 entra.
    expect(() => migrateDeploy(td.adminUrl)).toThrow();
    resolveRolledBack();
    expect(await encryptBackfill(app)).toMatchObject({ bad: 0 });
    migrateDeploy(td.adminUrl);
    expect(await columns('meals')).not.toContain('description');
    const p = (await admin.query('SELECT note_enc FROM pain_alerts WHERE id = $1', [B.ids.painAlertId])).rows[0].note_enc;
    expect(openHealth('pain_alerts', B.tenantId, B.ids.painAlertId!, p)).toBe(`dor antiga ${B.name}`);
  });
});
