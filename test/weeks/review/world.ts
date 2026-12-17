/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Cenário comum dos testes da revisão da semana (rotas 51 a 54). Cada caso usa um aluno novo da equipe A, para a semana anterior de um não mudar a regra do outro.
import { randomUUID } from 'node:crypto';
import { api } from '../../support/app.js';
import { grantConsent, type TeamSeed } from '../../support/seed-full.js';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';

export { buildWeeksWorld, type WeeksWorld };

export interface Case { athleteId: string; weekId: string; versionId: string; startDate: string }
let seq = 0;
const dateAt = (n: number): string => new Date(Date.UTC(2040, 0, 1 + n * 21)).toISOString().slice(0, 10);

/** Aluno novo da equipe A, vinculado ao treinador. Com `health`, a autorização está em vigor e a lesão (se pedida) é gravada. */
export async function newAthlete(w: WeeksWorld, o: { health?: boolean; injuryRegion?: string; team?: TeamSeed } = {}): Promise<string> {
  const t = o.team ?? w.A;
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo Revisao', 'x', true, '1990-01-01')`, [id, t.tenantId, `${id}@exemplo.test`]);
  await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, id, t.coachId, t.adminId]);
  if (o.health) await grantConsent(w.admin, t.tenantId, id, 'health');
  if (o.injuryRegion) {
    await w.admin.query(`INSERT INTO injuries (tenant_id, athlete_id, region, status, started_on, recorded_by) VALUES ($1, $2, $3, 'active', '2026-01-05', $4)`, [t.tenantId, id, o.injuryRegion, t.coachId]);
  }
  return id;
}

export async function addExercise(w: WeeksWorld, o: { regions?: string[]; equipment?: string[]; archived?: boolean; team?: TeamSeed; highImpact?: boolean; pattern?: string } = {}): Promise<string> {
  const t = o.team ?? w.A;
  const id = randomUUID();
  const slug = `rv_${id.replace(/-/g, '').slice(0, 20)}`;
  await w.admin.query(
    `INSERT INTO exercises (id, tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, high_impact, archived_at, created_by)
     VALUES ($1, $2, $3::text, $4, $3::text, $5, 'strength', 'revisao execucao', $6::text[], $7, $8, $9)`,
    [id, t.tenantId, slug, `Exercicio Revisao ${slug.slice(3, 9)}`, o.pattern ?? 'squat', o.regions ?? ['hip'], o.highImpact ?? false, o.archived ? new Date() : null, t.coachId],
  );
  for (const eq of o.equipment ?? []) await w.admin.query('INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code) VALUES ($1, $2, $3)', [t.tenantId, id, eq]);
  return id;
}

export interface SeedItem { exerciseId: string; sets?: number | null; reps?: number | null; loadKind?: string; loadValue?: number | null; origin?: string; change?: { field: 'pct_1rm' | 'rpe'; from: number; to: number; state: string } }
export interface SeedBlock { part?: number; kind: string; items: SeedItem[] }
export interface SeedDay { dayIndex: number; parts?: number; blocks: SeedBlock[] }

/** Grava uma árvore direto no banco (papel admin do teste). Devolve os ids dos itens na ordem dada. */
const TREE_GUARDS = ['week_days', 'week_blocks', 'week_items'] as const;

/**
 * Grava a árvore direto no banco, como dono das tabelas. Versão `published` ou `archived` tem a árvore imutável (migração 0015):
 * para montar o cenário, o teste desliga os três gatilhos de guarda só dentro desta transação.
 */
export async function seedTree(w: WeeksWorld, versionId: string, days: SeedDay[], t: TeamSeed = w.A): Promise<string[]> {
  const { state } = (await w.admin.query('SELECT state FROM week_versions WHERE id = $1', [versionId])).rows[0] as { state: string };
  const frozen = state === 'published' || state === 'archived';
  if (!frozen) return insertTree(w, versionId, days, t);
  await w.admin.query('BEGIN');
  try {
    for (const tb of TREE_GUARDS) await w.admin.query(`ALTER TABLE ${tb} DISABLE TRIGGER ${tb}_immutable`);
    const ids = await insertTree(w, versionId, days, t);
    for (const tb of TREE_GUARDS) await w.admin.query(`ALTER TABLE ${tb} ENABLE TRIGGER ${tb}_immutable`);
    await w.admin.query('COMMIT');
    return ids;
  } catch (e) {
    await w.admin.query('ROLLBACK');
    throw e;
  }
}

async function insertTree(w: WeeksWorld, versionId: string, days: SeedDay[], t: TeamSeed): Promise<string[]> {
  const ids: string[] = [];
  for (const d of days) {
    const dayId = (await w.admin.query('INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, $3, $4) RETURNING id', [t.tenantId, versionId, d.dayIndex, d.parts ?? 1])).rows[0].id;
    let bp = 0;
    for (const b of d.blocks) {
      const blockId = (await w.admin.query('INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, $3, $4, $5) RETURNING id', [t.tenantId, dayId, b.part ?? 1, bp++, b.kind])).rows[0].id;
      let pos = 0;
      for (const i of b.items) {
        ids.push((await w.admin.query(
          `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, load_value, origin, change_field, change_from, change_to, change_state)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
          [t.tenantId, blockId, pos++, i.exerciseId, i.sets ?? 3, i.reps ?? 5, i.loadKind ?? 'none', i.loadValue ?? null, i.origin ?? 'coach', i.change?.field ?? null, i.change?.from ?? null, i.change?.to ?? null, i.change?.state ?? null],
        )).rows[0].id as string);
      }
    }
  }
  return ids;
}

export async function newCase(w: WeeksWorld, o: {
  athleteId?: string; intent?: string; phase?: string; state?: string; versionNo?: number; health?: boolean; injuryRegion?: string; previous?: { phase?: string; days?: SeedDay[] }; startDate?: string;
} = {}): Promise<Case> {
  const n = seq++;
  const athleteId = o.athleteId ?? (await newAthlete(w, o));
  const startDate = o.startDate ?? dateAt(n + 1);
  if (o.previous) {
    const prev = new Date(Date.parse(`${startDate}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10);
    const pw = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [w.A.tenantId, athleteId, w.A.coachId, prev])).rows[0].id;
    const pv = (await w.admin.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
       VALUES ($1, $2, 1, 'published', 'progredir', $3, 'manual', 'empty', 'method-v1', $4, $5, now(), now()) RETURNING id`,
      [w.A.tenantId, pw, o.previous.phase ?? 'base', w.A.coachId, w.A.adminId],
    )).rows[0].id;
    if (o.previous.days) await seedTree(w, pv, o.previous.days);
  }
  const weekId = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [w.A.tenantId, athleteId, w.A.coachId, startDate])).rows[0].id as string;
  const state = o.state ?? 'draft';
  const published = state === 'published' || state === 'archived';
  const versionId = (await w.admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'manual', 'empty', 'method-v1', $7, $8, $9, $9) RETURNING id`,
    [w.A.tenantId, weekId, o.versionNo ?? 1, state, o.intent ?? 'progredir', o.phase ?? 'base', w.A.coachId, published ? w.A.adminId : null, published ? new Date() : null],
  )).rows[0].id as string;
  return { athleteId, weekId, versionId, startDate };
}

export const bodyItem = (exerciseId: string, over: Record<string, unknown> = {}) => ({
  exerciseId, sets: 3, reps: 5, perSide: false, durationSec: null, distanceM: null, calories: null, loadKind: 'none', loadValue: null, rpe: null, note: null, changeKeep: false, ...over,
});
export const bodyBlock = (kind: string, items: unknown[], over: Record<string, unknown> = {}) => ({ part: 1, kind, title: null, format: null, formatParams: {}, description: null, items, ...over });
export const bodyDay = (dayIndex: number, blocks: unknown[], over: Record<string, unknown> = {}) => ({ dayIndex, title: null, parts: 1, blocks, ...over });

export const put = (w: WeeksWorld, versionId: string, ifMatch: number | string | null, body: unknown, opts: { token?: string; headers?: Record<string, string> } = {}) =>
  api<any>(w.ai.app, 'PUT', `/v1/week-versions/${versionId}/content`, {
    token: opts.token ?? w.A.tokens.coach, body, headers: { ...(ifMatch === null ? {} : { 'if-match': String(ifMatch) }), ...(opts.headers ?? {}) },
  });
export const validate = (w: WeeksWorld, versionId: string, body?: unknown, token?: string) =>
  api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/validate`, { token: token ?? w.A.tokens.coach, body });
export const diff = (w: WeeksWorld, versionId: string, token?: string) => api<any>(w.ai.app, 'GET', `/v1/week-versions/${versionId}/diff`, { token: token ?? w.A.tokens.coach });
export const decide = (w: WeeksWorld, versionId: string, decisions: unknown[], opts: { token?: string; headers?: Record<string, string> } = {}) =>
  api<any>(w.ai.app, 'PUT', `/v1/week-versions/${versionId}/change-decisions`, { token: opts.token ?? w.A.tokens.coach, body: { decisions }, headers: opts.headers });

export const versionRow = async (w: WeeksWorld, versionId: string) => (await w.admin.query('SELECT revision, state, updated_at FROM week_versions WHERE id = $1', [versionId])).rows[0] as { revision: number; state: string; updated_at: Date };
export const itemRows = async (w: WeeksWorld, versionId: string) =>
  (await w.admin.query(
    `SELECT i.id, i.exercise_id, i.origin, i.load_kind, i.load_value::float8 AS load_value, i.change_field, i.change_from::float8 AS change_from, i.change_to::float8 AS change_to, i.change_state
     FROM week_items i JOIN week_blocks b ON b.id = i.block_id JOIN week_days d ON d.id = b.day_id WHERE d.version_id = $1 ORDER BY d.day_index, b.part, b.position, i.position`, [versionId],
  )).rows as any[];
export const auditRows = async (w: WeeksWorld, action: string, objectId: string) =>
  (await w.admin.query('SELECT meta FROM audit_log WHERE action = $1 AND object_id = $2 ORDER BY id', [action, objectId])).rows.map((r) => r.meta as any);
