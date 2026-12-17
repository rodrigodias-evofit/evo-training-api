/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Apoio dos testes da aprovação (HIST-ET-015): semana de teste montada por SQL do dono do banco e as chamadas das rotas 56, 57 e 62.
import { randomUUID } from 'node:crypto';
import { api } from '../../support/app.js';
import type { TeamSeed } from '../../support/seed-full.js';
import { idem, type WeeksWorld } from '../harness.js';

export interface ItemSpec {
  exerciseId: string; sets?: number | null; reps?: number | null; loadKind?: 'none' | 'pct_1rm' | 'rpe' | 'kg'; loadValue?: number | null;
  origin?: 'ai' | 'coach'; change?: { field: 'pct_1rm' | 'rpe'; from: number; to: number; state: 'pending' | 'confirmed' | 'reverted' } | null;
  dayIndex?: number; blockKind?: string;
}
export interface DraftSpec {
  start: string; items: ItemSpec[]; intent?: string; phase?: string; state?: 'draft' | 'in_review'; source?: 'ai' | 'manual' | 'copy'; t?: TeamSeed;
}

/** Exercícios livres da equipe (sem equipamento, vídeo válido), um por padrão: o motor não vê repetição de movimento. */
export async function freeExercises(w: WeeksWorld, t: TeamSeed = w.A, n = 6): Promise<string[]> {
  const r = await w.admin.query("SELECT id FROM exercises WHERE tenant_id = $1 AND slug LIKE 'ex\\_%' ORDER BY slug LIMIT $2", [t.tenantId, n]);
  return r.rows.map((x) => x.id as string);
}

/** Exercício novo da equipe com as regiões pedidas, sem equipamento. */
export async function exerciseWith(w: WeeksWorld, regions: string[], pattern = 'core', t: TeamSeed = w.A): Promise<string> {
  const slug = `reg_${randomUUID().slice(0, 8)}`;
  return (await w.admin.query(
    `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, created_by)
     VALUES ($1, $2, $3, $4, $5, 'accessory', $6, $7::text[], $8) RETURNING id`,
    [t.tenantId, slug, `Exercicio Regiao ${slug}`, `exercicio regiao ${slug}`, pattern, `${slug.replace(/_/g, ' ')} execucao`, regions, t.coachId],
  )).rows[0].id as string;
}

/** Semana nova do aluno com uma versão aberta e a árvore dada (cada item num dia, um bloco por dia e tipo). */
export async function draftWeek(w: WeeksWorld, s: DraftSpec): Promise<{ weekId: string; versionId: string }> {
  const t = s.t ?? w.A;
  const weekId = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [t.tenantId, t.athleteId, t.coachId, s.start])).rows[0].id as string;
  const versionId = (await w.admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by)
     VALUES ($1, $2, 1, 'draft', $3, $4, $5, 'empty', 'method-v1', $6) RETURNING id`,
    [t.tenantId, weekId, s.intent ?? 'progredir', s.phase ?? 'base', s.source ?? 'manual', t.coachId],
  )).rows[0].id as string;
  await putTree(w, t, versionId, s.items);
  if (s.state === 'in_review') await w.admin.query("UPDATE week_versions SET state = 'in_review' WHERE id = $1", [versionId]);
  return { weekId, versionId };
}

/** Grava a árvore de uma versão aberta (apaga a anterior). Itens no dia `dayIndex` (padrão: o índice na lista mais 1). */
export async function putTree(w: WeeksWorld, t: TeamSeed, versionId: string, items: ItemSpec[]): Promise<void> {
  await w.admin.query('DELETE FROM week_days WHERE version_id = $1', [versionId]);
  const days = new Map<number, string>();
  let pos = 0;
  for (const [i, it] of items.entries()) {
    const di = it.dayIndex ?? i + 1;
    if (!days.has(di)) days.set(di, (await w.admin.query('INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, $3, 1) RETURNING id', [t.tenantId, versionId, di])).rows[0].id as string);
    const block = (await w.admin.query("INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, $3, $4) RETURNING id", [t.tenantId, days.get(di), pos++, it.blockKind ?? 'accessory'])).rows[0].id as string;
    await w.admin.query(
      `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, load_value, origin, change_field, change_from, change_to, change_state)
       VALUES ($1, $2, 0, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [t.tenantId, block, it.exerciseId, it.sets === undefined ? 3 : it.sets, it.reps === undefined ? 8 : it.reps, it.loadKind ?? 'none', it.loadValue ?? null, it.origin ?? 'coach',
        it.change?.field ?? null, it.change?.from ?? null, it.change?.to ?? null, it.change?.state ?? null],
    );
  }
}

export const approve = (w: WeeksWorld, versionId: string, body: Record<string, unknown> = { confirmedWarnings: [], restrictionConfirmed: true }, opts: { token?: string; headers?: Record<string, string> } = {}) =>
  api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/approve`, { token: opts.token ?? w.A.tokens.coach, body, headers: opts.headers ?? idem() });
export const newVersion = (w: WeeksWorld, versionId: string, token?: string) =>
  api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/new-version`, { token: token ?? w.A.tokens.coach, body: {}, headers: idem() });
export const currentWeek = (w: WeeksWorld, token?: string) => api<any>(w.ai.app, 'GET', '/v1/athletes/me/weeks/current', { token: token ?? w.A.tokens.athlete });

export const stateOf = async (w: WeeksWorld, versionId: string): Promise<any> =>
  (await w.admin.query('SELECT state, approved_by, approved_at, published_at, change_summary, warnings_ack, revision, restriction_confirmed_by, restriction_confirmed_at, delivered_at FROM week_versions WHERE id = $1', [versionId])).rows[0];
export const auditCount = async (w: WeeksWorld, action: string, objectId: string): Promise<number> =>
  Number((await w.admin.query('SELECT count(*) AS n FROM audit_log WHERE action = $1 AND object_id = $2', [action, objectId])).rows[0].n);
