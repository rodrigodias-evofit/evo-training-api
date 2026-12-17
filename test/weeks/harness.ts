/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// API inteira com a fila em modo de teste (nenhum trabalhador roda sozinho; `drain()` trata os pendentes). Banco próprio por arquivo.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { BossService } from '../../src/platform/queue/index.js';
import { buildTestAi, type TestAi } from '../ai/ai-harness.js';
import { api } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { grantConsent, seedFull, type TeamSeed } from '../support/seed-full.js';

export interface WeeksWorld {
  td: TestDatabase;
  admin: pg.Client;
  A: TeamSeed;
  B: TeamSeed;
  ai: TestAi;
  boss: BossService;
  close(): Promise<void>;
}

const PATTERNS = ['squat', 'hinge', 'lunge', 'push_h', 'push_v', 'pull_h', 'pull_v', 'carry'];
const KINDS = ['strength', 'gymnastics', 'cardio', 'accessory'];

/** Catálogo grande o bastante para o motor aceitar a semana do gateway falso (cada equipe recebe `n` exercícios sem equipamento). */
export async function addExercises(admin: pg.Client, t: TeamSeed, n = 40): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const slug = `ex_${t.name.endsWith('A') ? 'a' : 'b'}_${String(i).padStart(2, '0')}`;
    ids.push((await admin.query(
      `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, ARRAY['hip'], $8) RETURNING id`,
      [t.tenantId, slug, `Exercicio Exemplo ${slug}`, `exercicio exemplo ${slug}`, PATTERNS[i % PATTERNS.length], KINDS[i % KINDS.length], `${slug.replace(/_/g, ' ')} execucao`, t.coachId],
    )).rows[0].id as string);
  }
  return ids;
}

export async function buildWeeksWorld(label: string, env: Record<string, string> = {}): Promise<WeeksWorld> {
  const td = await createTestDatabase(label);
  const admin = await connect(td.adminUrl);
  const { teamA: A, teamB: B } = await seedFull(td.adminUrl);
  await addExercises(admin, A);
  await addExercises(admin, B, 5);
  await admin.query('UPDATE teams SET ai_limit_micro = 100000000 WHERE id = ANY($1)', [[A.tenantId, B.tenantId]]);
  const ai = await buildTestAi(td.appUrl, td.opsUrl, { AI_LIMIT_WEEK_PER_HOUR: '1000', ...env });
  return {
    td, admin, A, B, ai, boss: ai.app.get(BossService),
    close: async () => { await ai.close(); await admin.end(); await td.drop(); },
  };
}

export const idem = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });
export const health = (w: WeeksWorld, t: TeamSeed = w.A, decision: 'granted' | 'revoked' = 'granted') => grantConsent(w.admin, t.tenantId, t.athleteId, 'health', decision);

export const createWeek = (w: WeeksWorld, body: Record<string, unknown>, opts: { t?: TeamSeed; headers?: Record<string, string> } = {}) => {
  const t = opts.t ?? w.A;
  return api<any>(w.ai.app, 'POST', `/v1/athletes/${t.athleteId}/weeks`, { token: t.tokens.coach, body, headers: opts.headers ?? idem() });
};
export const getVersion = (w: WeeksWorld, versionId: string, token: string) => api<any>(w.ai.app, 'GET', `/v1/week-versions/${versionId}`, { token });

/** Semana publicada de teste (sem passar pela aprovação). `tree` roda com a versão ainda rascunho: depois de publicada, a árvore é imutável (HIST-ET-015). */
export async function publishedWeek(w: WeeksWorld, startDate: string, intent = 'progredir', phase = 'base', t: TeamSeed = w.A, tree?: (versionId: string) => Promise<void>): Promise<{ weekId: string; versionId: string }> {
  const weekId = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [t.tenantId, t.athleteId, t.coachId, startDate])).rows[0].id as string;
  const versionId = (await w.admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
     VALUES ($1, $2, 1, 'draft', $3, $4, 'manual', 'empty', 'method-v1', $5, $6, now(), now()) RETURNING id`,
    [t.tenantId, weekId, intent, phase, t.coachId, t.adminId],
  )).rows[0].id as string;
  if (tree) await tree(versionId);
  await w.admin.query("UPDATE week_versions SET state = 'published' WHERE id = $1", [versionId]);
  return { weekId, versionId };
}

export const count = async (w: WeeksWorld, sql: string, args: unknown[] = []): Promise<number> => Number((await w.admin.query(sql, args)).rows[0].n);
