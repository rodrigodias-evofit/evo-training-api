// HIST-ET-028, critério 10b: reaplicar apagamentos depois de restaurar um backup (L-50, L-66).
// A parte com banco usa a API inteira em processo (rota 101 e trabalho `privacy.erase` da HIST-ET-027, papel `app`). O backup é uma cópia
// do banco de teste (CREATE DATABASE ... TEMPLATE), tirada com a API parada; restaurar é apagar o banco e recriá-lo da cópia. Pessoas fictícias.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BossService } from '../../src/platform/queue/index.ts';
import { person, requestDeletion } from '../../test/privacy/support.ts';
import { createTestApp } from '../../test/support/app.ts';
import { connect, createTestDatabase } from '../../test/support/db.ts';
import { baseUrls } from '../../test/support/env.ts';
import { sealHealth } from '../../test/support/health-text.ts';
import { seedFull } from '../../test/support/seed-full.ts';
import { databaseUrl, describeTarget, LEDGER_KEYS, parseLedger } from '../reapply-erasures.mjs';

const root = new URL('../..', import.meta.url).pathname;
const script = `${root}scripts/reapply-erasures.mjs`;
const run = (args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, REAPPLY_DATABASE_URL: 'postgresql://ninguem@127.0.0.1:1/evo_test_nada' } });
const item = { id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', tenant_id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c', user_id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d', completed_at: '2027-01-10T12:00:00.000Z' };

describe('reapply-erasures: argumentos', () => {
  it('exige um modo só', () => {
    for (const args of [[], ['--export-ledger', 'a.json', '--ledger', 'b.json']]) {
      const r = run(args);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('uso: reapply-erasures.mjs');
    }
  });
  it('--export-ledger só lê: recusa --confirm', () => {
    const r = run(['--export-ledger', 'a.json', '--confirm']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('não aceita --confirm');
  });
});

// Auditoria final: o script nunca usa DATABASE_URL (num servidor ela aponta para o banco vivo) e mostra o alvo antes de agir.
describe('reapply-erasures: alvo explícito', () => {
  const VIVO = 'postgresql://app:segredo-vivo@127.0.0.1:1/evo_banco_vivo';
  it('usa REAPPLY_DATABASE_URL; sem ela, só o padrão local; DATABASE_URL nunca', () => {
    expect(databaseUrl({ REAPPLY_DATABASE_URL: 'postgresql://a@h/x', DATABASE_URL: VIVO }, () => 'dev')).toBe('postgresql://a@h/x');
    expect(databaseUrl({ DATABASE_URL: VIVO }, () => undefined)).toBeUndefined();
    expect(databaseUrl({ DATABASE_URL: VIVO }, () => 'postgresql://app@127.0.0.1:55432/evo_dev')).toBe('postgresql://app@127.0.0.1:55432/evo_dev');
  });
  it('descreve o alvo com host e banco, sem usuário nem senha', () => {
    expect(describeTarget(VIVO)).toBe('host 127.0.0.1:1, banco evo_banco_vivo');
  });
  it('mostra o alvo antes de conectar', () => {
    const d = mkdtempSync(join(tmpdir(), 'evo-reapply-alvo-'));
    try {
      writeFileSync(join(d, 'livro.json'), '[]');
      const r = run(['--ledger', join(d, 'livro.json')]);
      expect(r.status).toBe(1); // a porta 1 não responde
      expect(r.stdout.split('\n')[0]).toBe('alvo: host 127.0.0.1:1, banco evo_test_nada; modo: conferir (modo seco, não escreve)');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('com só DATABASE_URL no ambiente, o banco dela não é usado nem citado', () => {
    const d = mkdtempSync(join(tmpdir(), 'evo-reapply-vivo-'));
    try {
      writeFileSync(join(d, 'livro.json'), '[]');
      const r = spawnSync(process.execPath, [script, '--ledger', join(d, 'livro.json')], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, DATABASE_URL: VIVO } });
      expect(r.stdout + r.stderr).not.toContain('evo_banco_vivo');
      expect(r.stdout + r.stderr).not.toContain('segredo-vivo');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('reapply-erasures: o livro guarda só ids e datas', () => {
  it('as chaves do livro são id, tenant_id, user_id e completed_at', () => {
    expect(LEDGER_KEYS).toEqual(['id', 'tenant_id', 'user_id', 'completed_at']);
  });
  it('aceita o livro certo', () => {
    expect(parseLedger(JSON.stringify([item]))).toEqual([item]);
    expect(parseLedger('[]')).toEqual([]);
  });
  it('recusa livro com campo a mais (nome, e-mail, cleanup) ou faltando', () => {
    for (const bad of [{ ...item, name: 'Aluno Exemplo' }, { ...item, email: 'aluno@exemplo.test' }, { ...item, cleanup: {} }, { id: item.id, tenant_id: item.tenant_id, user_id: item.user_id }]) {
      expect(() => parseLedger(JSON.stringify([bad]))).toThrow(/livro inválido/);
    }
  });
  it('recusa id que não é UUID, data inválida e arquivo que não é lista', () => {
    expect(() => parseLedger(JSON.stringify([{ ...item, user_id: 'x' }]))).toThrow(/UUID/);
    expect(() => parseLedger(JSON.stringify([{ ...item, completed_at: 'ontem' }]))).toThrow(/data/);
    expect(() => parseLedger(JSON.stringify({ items: [item] }))).toThrow(/lista/);
  });
});

// Backup restaurado que traz de volta o aluno apagado: o livro externo (só ids e datas) leva o pedido de volta à fila.
const SUBJECT = { name: 'Aluno Exemplo Reaplicado', email: 'aluno.reaplicado@exemplo.test' };
const SENTINELS = { meal: 'refeicao-sentinela-reaplica-4b1e', injury: 'lesao-sentinela-reaplica-8d27' };

describe('reapply-erasures: backup restaurado traz de volta o aluno apagado (banco de teste)', { timeout: 120_000 }, () => {
  let td;
  let w; // { app, admin, A, B }: o formato que test/privacy/support.ts usa
  let teams;
  let subject;
  let deletionId;
  let otherDeletionId;
  let dir;
  let ledgerFile;
  const snap = () => `${td.name}_snap`;

  const openWorld = async () => {
    const app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
    w = { app, admin: await connect(td.adminUrl), A: teams.teamA, B: teams.teamB };
  };
  const closeWorld = async () => {
    await w.app.close();
    await w.admin.end();
  };
  /** Comando no banco de manutenção (evo_migrator). O pool da fila fecha depois do `app.close()`: espera a última conexão sair. */
  const maintenance = async (sqls) => {
    const c = await connect(baseUrls().migrator);
    try {
      for (const sql of sqls) {
        for (let i = 0; ; i++) {
          try {
            await c.query(sql);
            break;
          } catch (e) {
            if (!['55006', '42501'].includes(e.code) || i >= 150) throw e;
            await new Promise((r) => setTimeout(r, 100));
          }
        }
      }
    } finally {
      await c.end();
    }
  };
  const script = (args) => {
    const r = spawnSync(process.execPath, [`${root}scripts/reapply-erasures.mjs`, ...args], {
      cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, REAPPLY_DATABASE_URL: td.appUrl },
    });
    if (r.status !== 0) throw new Error(`reapply-erasures saiu com ${r.status}: ${r.stderr}`);
    return JSON.parse(r.stdout.trim().split('\n').at(-1));
  };
  const one = async (sql, params) => (await w.admin.query(sql, params)).rows[0];
  const count = async (sql, params) => Number((await w.admin.query(sql, params)).rows[0].n);
  /** Linhas de saúde e de conta do aluno que o apagamento remove. */
  const subjectRows = async () => ({
    meals: await count('SELECT count(*) AS n FROM meals WHERE athlete_id = $1', [subject.id]),
    measurements: await count('SELECT count(*) AS n FROM body_measurements WHERE athlete_id = $1', [subject.id]),
    injuries: await count('SELECT count(*) AS n FROM injuries WHERE athlete_id = $1', [subject.id]),
  });
  /** Trabalhos `privacy.erase` do pedido ainda por rodar (o pg-boss guarda os concluídos com o estado `completed`). */
  const eraseJobs = () => count(
    `SELECT count(*) AS n FROM pgboss.job WHERE name = 'privacy.erase' AND data ->> 'objectId' = $1 AND state IN ('created', 'retry', 'active')`, [deletionId],
  );

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'evo-reapply-'));
    ledgerFile = join(dir, 'apagamentos.json');
    process.env.STORAGE_DIR = join(dir, 'storage');
    td = await createTestDatabase('reapply');
    teams = await seedFull(td.adminUrl);
    // O seed traz um pedido `done` por equipe no treinador, que segue ativo (fixture de isolamento da HIST-ET-027). Aqui o livro precisa
    // refletir só o apagamento deste teste: sem isso o treinador do seed apareceria como "voltou".
    const seedAdmin = await connect(td.adminUrl);
    await seedAdmin.query('DELETE FROM deletion_requests');
    await seedAdmin.end();
    await openWorld();
    subject = await person(w, { name: SUBJECT.name, email: SUBJECT.email, consents: ['health', 'health_diary'] });
    const t = teams.teamA.tenantId;
    const mealId = randomUUID();
    await w.admin.query(
      `INSERT INTO meals (id, tenant_id, athlete_id, eaten_at, kind, description_enc, kcal, protein_g, carbs_g, fat_g) VALUES ($1, $2, $3, '2027-05-03T12:00:00Z', 'lunch', $4, 600, 30, 70, 20)`,
      [mealId, t, subject.id, sealHealth('meals', t, mealId, SENTINELS.meal)],
    );
    await w.admin.query(`INSERT INTO body_measurements (tenant_id, athlete_id, measured_on, weight_kg, waist_cm) VALUES ($1, $2, '2027-05-03', 75.5, 80)`, [t, subject.id]);
    const injuryId = randomUUID();
    await w.admin.query(
      `INSERT INTO injuries (id, tenant_id, athlete_id, region, status, started_on, recorded_by, note_enc) VALUES ($1, $2, $3, 'knee', 'active', '2026-01-05', $4, $5)`,
      [injuryId, t, subject.id, teams.teamA.coachId, sealHealth('injuries', t, injuryId, SENTINELS.injury)],
    );
  }, 180_000);

  afterAll(async () => {
    await w?.app.close().catch(() => undefined);
    await w?.admin.end().catch(() => undefined);
    if (td) await maintenance([`DROP DATABASE IF EXISTS ${snap()} WITH (FORCE)`]);
    await td?.drop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('(1) tira um instantâneo do banco antes do pedido de apagamento', async () => {
    expect(await subjectRows()).toEqual({ meals: 1, measurements: 1, injuries: 1 });
    await closeWorld();
    await maintenance([`CREATE DATABASE ${snap()} TEMPLATE ${td.name}`]);
    await openWorld();
    const c = await connect(baseUrls(snap()).migrator);
    try {
      expect((await c.query('SELECT status, name FROM users WHERE id = $1', [subject.id])).rows[0]).toEqual({ status: 'active', name: SUBJECT.name });
    } finally {
      await c.end();
    }
  });

  it('(2) cria o pedido e roda o apagamento até done', async () => {
    const r = await requestDeletion(w, subject.token);
    expect(r.status, r.text).toBe(202);
    deletionId = r.body.deletionId;
    expect(await w.app.get(BossService).drain('privacy.erase')).toMatchObject({ failed: 0 });
    expect(await one('SELECT status FROM deletion_requests WHERE id = $1', [deletionId])).toEqual({ status: 'done' });
    expect(await one('SELECT status, name, birth_date FROM users WHERE id = $1', [subject.id])).toEqual({ status: 'erased', name: 'Usuário apagado', birth_date: null });
    expect(await subjectRows()).toEqual({ meals: 0, measurements: 0, injuries: 0 });
    // pedido de outro aluno que não terminou (falhou): não entra no livro
    otherDeletionId = (await one(
      `INSERT INTO deletion_requests (tenant_id, user_id, status, failure_code) VALUES ($1, $2, 'failed', 'rest') RETURNING id`,
      [teams.teamB.tenantId, teams.teamB.athleteId],
    )).id;
  });

  it('(3) --export-ledger grava só ids e datas dos pedidos done', async () => {
    expect(script(['--export-ledger', ledgerFile])).toEqual({ exported: 1, file: ledgerFile });
    const ledger = parseLedger(readFileSync(ledgerFile, 'utf8'));
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ id: deletionId, tenant_id: teams.teamA.tenantId, user_id: subject.id });
    expect(Object.keys(ledger[0]).sort()).toEqual([...LEDGER_KEYS].sort());
    expect(Date.parse(ledger[0].completed_at)).not.toBeNaN();
    expect(readFileSync(ledgerFile, 'utf8')).not.toContain(otherDeletionId);
  });

  it('(4) restaura o instantâneo: o aluno volta e a linha de deletion_requests some', async () => {
    await closeWorld();
    await maintenance([`DROP DATABASE ${td.name} WITH (FORCE)`, `CREATE DATABASE ${td.name} TEMPLATE ${snap()}`]);
    await openWorld();
    expect(await one('SELECT status, name, email FROM users WHERE id = $1', [subject.id])).toEqual({ status: 'active', name: SUBJECT.name, email: SUBJECT.email });
    expect(await subjectRows()).toEqual({ meals: 1, measurements: 1, injuries: 1 });
    expect(await count('SELECT count(*) AS n FROM deletion_requests', [])).toBe(0);
  });

  it('(5) --ledger sem --confirm lista 1 e não muda nada', async () => {
    const before = await count(`SELECT count(*) AS n FROM pgboss.job WHERE name = 'privacy.erase'`, []);
    const out = script(['--ledger', ledgerFile]);
    expect(out).toEqual({
      ledger: 1, reapplied: 0, alreadyClean: 0, inProgress: 0, dryRun: true,
      returned: [{ id: deletionId, tenant_id: teams.teamA.tenantId, user_id: subject.id }],
    });
    expect(await one('SELECT status FROM users WHERE id = $1', [subject.id])).toEqual({ status: 'active' });
    expect(await count('SELECT count(*) AS n FROM deletion_requests', [])).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM pgboss.job WHERE name = 'privacy.erase'`, [])).toBe(before);
    expect(await count('SELECT count(*) AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL', [subject.id])).toBe(1);
  });

  it('(6) --ledger --confirm reenfileira 1; depois do trabalho o aluno está apagado de novo', async () => {
    const out = script(['--ledger', ledgerFile, '--confirm']);
    expect(out).toMatchObject({ ledger: 1, reapplied: 1, alreadyClean: 0, inProgress: 0, dryRun: false });
    // o mesmo estado que a rota 101 deixa: pedido queued com o mesmo id, usuário erasing, sessões revogadas e o trabalho na fila
    expect(await one('SELECT status, user_id, completed_at FROM deletion_requests WHERE id = $1', [deletionId])).toEqual({ status: 'queued', user_id: subject.id, completed_at: null });
    expect(await one('SELECT status FROM users WHERE id = $1', [subject.id])).toEqual({ status: 'erasing' });
    expect((await w.admin.query('SELECT revoked_reason FROM sessions WHERE user_id = $1', [subject.id])).rows).toEqual([{ revoked_reason: 'account_erase' }]);
    expect(await eraseJobs()).toBe(1);
    const job = await one(`SELECT data FROM pgboss.job WHERE name = 'privacy.erase' AND data ->> 'objectId' = $1`, [deletionId]);
    expect(Object.keys(job.data).sort()).toEqual(['objectId', 'requestId', 'tenantId']);
    expect(job.data.tenantId).toBe(teams.teamA.tenantId);

    expect(await w.app.get(BossService).drain('privacy.erase')).toMatchObject({ processed: 1, failed: 0 });
    expect(await one('SELECT status FROM deletion_requests WHERE id = $1', [deletionId])).toEqual({ status: 'done' });
    expect(await one('SELECT status, name, email, password_hash, birth_date FROM users WHERE id = $1', [subject.id])).toEqual({
      status: 'erased', name: 'Usuário apagado', email: `erased-${subject.id}@invalid`, password_hash: null, birth_date: null,
    });
    expect(await subjectRows()).toEqual({ meals: 0, measurements: 0, injuries: 0 });
    expect(await count('SELECT count(*) AS n FROM sessions WHERE user_id = $1', [subject.id])).toBe(0);
    // nenhuma coluna de texto do esquema public guarda o nome, o e-mail ou as sentinelas do aluno
    const cols = (await w.admin.query(
      `SELECT table_name, column_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.data_type IN ('text', 'character varying', 'jsonb')`,
    )).rows;
    const found = [];
    for (const { table_name, column_name } of cols) {
      for (const v of [SUBJECT.name, SUBJECT.email, SENTINELS.meal, SENTINELS.injury]) {
        if ((await count(`SELECT count(*) AS n FROM "${table_name}" WHERE "${column_name}"::text ILIKE $1`, [`%${v}%`])) > 0) found.push(`${table_name}.${column_name}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('(7) rodar de novo lista 0 reaplicados', async () => {
    expect(script(['--ledger', ledgerFile, '--confirm'])).toEqual({ ledger: 1, reapplied: 0, alreadyClean: 1, inProgress: 0, dryRun: false, returned: [] });
    expect(await eraseJobs()).toBe(0); // nenhum trabalho novo entrou
    expect(await one('SELECT status FROM deletion_requests WHERE id = $1', [deletionId])).toEqual({ status: 'done' });
  });

  it('(8) o arquivo do livro não contém nome, e-mail nem texto livre', () => {
    const text = readFileSync(ledgerFile, 'utf8');
    for (const v of [SUBJECT.name, SUBJECT.email, SENTINELS.meal, SENTINELS.injury, 'cleanup', 'Usuário apagado', '@']) expect(text, v).not.toContain(v);
    // só UUID, data ISO e as quatro chaves
    const values = JSON.parse(text).flatMap((it) => Object.values(it));
    for (const v of values) expect(String(v)).toMatch(/^([0-9a-f-]{36}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/);
  });
});
