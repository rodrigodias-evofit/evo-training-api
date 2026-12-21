// Ensaio do down.sql (T-5 não testou). Cada teste usa um banco limpo e o script real migrate-down.mjs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createCleanDatabase, migrateDeploy, type TestDatabase } from '../support/db.js';

const root = new URL('../..', import.meta.url).pathname;
const script = `${root}scripts/migrate-down.mjs`;
const fx = (p: string) => `${root}scripts/__tests__/fixtures/down/${p}`;
let td: TestDatabase;
let c: pg.Client;

const down = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args, '--target-db', td.name], { cwd: root, encoding: 'utf8', env: { ...process.env, MIGRATION_DATABASE_URL: td.adminUrl } });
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

/** Toda migração, na ordem. Cada história acrescenta uma linha no fim, com as tabelas e as funções que cria. */
const steps: { name: string; tables: string[]; funcs: string[] }[] = [
  { name: '202701010001_s0_platform_base', tables: [], funcs: ['app_tenant_id', 'evo_append_only_guard', 'evo_enable_tenant_rls', 'set_updated_at'] },
  {
    name: '202701010004_s1_identity_core',
    tables: ['audit_log', 'consent_texts', 'login_throttle', 'sessions', 'teams', 'terms_acceptances', 'users'],
    funcs: ['audit_log_guard', 'gate_active_tenants', 'gate_user_by_email', 'users_adult_check'],
  },
  { name: '202701010005_s1_teams_invites', tables: ['idempotency_keys', 'invites', 'password_resets'], funcs: [] },
  { name: '202701010006_s1_access_links', tables: ['athlete_links'], funcs: [] },
  {
    name: '202701010009_s2_catalog_core',
    tables: ['equipment_types', 'exercise_equipment', 'exercise_substitutes', 'exercises', 'movement_patterns'],
    funcs: ['exercise_child_tenant_guard', 'exercise_substitute_ref_guard'],
  },
  { name: '202701010010_s2_consents_flags', tables: ['consents', 'feature_flags'], funcs: [] },
  { name: '202701010011_s2_athletes_profile', tables: ['athlete_equipment', 'athlete_marks', 'athlete_profiles', 'injuries'], funcs: ['athlete_mark_exercise_guard'] },
  { name: '202701010012_s3_ai_core', tables: ['ai_budget_periods', 'ai_requests'], funcs: [] },
  { name: '202701010013_s3_weeks_tree', tables: ['week_blocks', 'week_days', 'week_items', 'week_versions', 'weeks'], funcs: ['week_items_exercise_guard'] },
  { name: '202701010015_s3_week_immutable', tables: [], funcs: ['week_tree_guard', 'week_tree_parent_state', 'week_version_guard'] },
  { name: '202701010017_s4_pdf_artifacts', tables: ['pdf_artifacts'], funcs: [] },
  { name: '202701010018_s4_training_core', tables: ['pain_alerts', 'workout_sessions', 'workout_sets'], funcs: [] },
  {
    name: '202701010021_s5_wods_core',
    tables: ['cohort_members', 'cohorts', 'wod_blocks', 'wod_movements', 'wod_results', 'wods'],
    funcs: ['wod_children_guard', 'wods_guard'],
  },
  { name: '202701010022_s5_pdf_wod', tables: [], funcs: [] },
  // HIST-ET-023
  { name: '202701010023_s5_media_meals', tables: ['meals', 'photos'], funcs: [] },
  // HIST-ET-024
  { name: '202701010024_s5_meal_analyses', tables: ['meal_analyses'], funcs: [] },
  // HIST-ET-025
  { name: '202701010025_s6_body_measurements', tables: ['body_measurements'], funcs: [] },
  // HIST-ET-027
  { name: '202701010027_s6_privacy_rights', tables: ['deletion_requests', 'export_requests'], funcs: [] },
  // Correção da auditoria final: varredura de privacidade também nas equipes desativadas
  { name: '202701010028_s6_sweep_tenants', tables: [], funcs: ['gate_sweep_tenants'] },
  // fix/idade: quem convida confirma 18 anos ou mais (colunas novas em invites)
  { name: '202701010029_adult_confirm_invites', tables: [], funcs: [] },
  // Retenção: registro de acesso, guardas de prazo e funções de porta da limpeza diária
  {
    name: '202701010030_s6_retencao',
    tables: ['access_ip_log'],
    funcs: ['access_ip_log_guard', 'gate_retention_access', 'gate_retention_audit', 'gate_retention_audit_operator', 'gate_retention_proofs', 'proof_retention_guard'],
  },
  // Texto livre de saúde cifrado na aplicação: colunas cifradas (031) e apagamento do texto puro (032)
  { name: '202701010031_s6_health_text_enc', tables: [], funcs: [] },
  { name: '202701010032_s6_health_text_drop', tables: [], funcs: [] },
  // Aviso de privacidade versão 2: só textos novos em consent_texts
  { name: '202701010033_aviso_v2', tables: [], funcs: [] },
  // Descanso por exercício: só a coluna week_items.rest_sec
  { name: '202701010034_week_rest', tables: [], funcs: [] },
];
/** Última migração de cada etiqueta, do mesmo arquivo que o script usa. */
const releases = JSON.parse(readFileSync(`${root}scripts/release-map.json`, 'utf8')) as Record<string, string>;
const upTo = (tag: string) => steps.filter((s) => s.name.slice(0, 12) <= releases[tag]!);
const tables = async () =>
  (await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")).rows.map((r) => r.table_name as string);
const expectSchema = async (list: typeof steps) => {
  expect(await applied()).toEqual(list.map((s) => s.name));
  expect(await tables()).toEqual(['_prisma_migrations', ...list.flatMap((s) => s.tables)].sort());
  expect(await funcs()).toEqual(list.flatMap((s) => s.funcs).sort());
};

describe('down.sql', () => {
  it('a lista deste teste tem toda migração do repositório', () => {
    const dirs = readdirSync(`${root}prisma/migrations`, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(steps.map((s) => s.name)).toEqual(dirs);
  });

  it('desce tudo e sobe de novo sem perder o dado de sonda', async () => {
    migrateDeploy(td.adminUrl);
    await expectSchema(steps);

    await c.query('CREATE SCHEMA probe; CREATE TABLE probe.items (id int PRIMARY KEY, label text NOT NULL)');
    await c.query("INSERT INTO probe.items VALUES (1,'a'),(2,'b'),(3,'c')");
    const s0 = await sonda();

    // dado de sonda: uma equipe, um usuário e um convite
    await c.query(`INSERT INTO teams (id, name, name_key) VALUES ('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 'Equipe Sonda', 'equipe sonda')`);
    await c.query(`INSERT INTO users (tenant_id, email, name, is_coach) VALUES ('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 'sonda@exemplo.test', 'Sonda', true)`);
    await c.query(`INSERT INTO invites (tenant_id, email, is_coach, token_hash, expires_at) VALUES ('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 'convite-sonda@exemplo.test', true, '\\x01', now() + interval '1 day')`);

    const r = down('v0.0.0', '--confirm-data-loss');
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(await funcs()).toEqual([]);
    expect(await applied()).toEqual([]);
    expect(await sonda()).toBe(s0);

    migrateDeploy(td.adminUrl);
    await expectSchema(steps);
    expect(await sonda()).toBe(s0);
  });

  // Da etiqueta mais nova para a mais antiga: cada volta desfaz só o que veio depois dela, e a subida devolve tudo.
  it.each(Object.keys(releases).reverse().map((tag) => [tag]))('descer até %s para no ponto certo, em ordem inversa, e a subida devolve tudo', async (tag) => {
    const keep = upTo(tag);
    const gone = steps.slice(keep.length).reverse();
    const destroys = gone.some((s) => readFileSync(`${root}prisma/migrations/${s.name}/down.sql`, 'utf8').includes('evo:destroys-data'));
    const sem = down(tag);
    expect(sem.status, sem.stderr + sem.stdout).toBe(destroys ? 1 : 0);
    if (destroys) {
      expect(sem.stderr).toContain('esta volta apagaria dado de aluno');
      await expectSchema(steps); // recusou antes de mexer
      const r = down(tag, '--confirm-data-loss');
      expect(r.status, r.stderr + r.stdout).toBe(0);
      const at = gone.map((s) => r.stdout.indexOf(`${s.name}: desceu`));
      expect(at.every((x) => x >= 0)).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
    await expectSchema(keep);
    const again = down(tag, '--confirm-data-loss');
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('nada a descer');
    migrateDeploy(td.adminUrl);
    await expectSchema(steps);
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
