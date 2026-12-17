/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Ajudas dos testes de ficha, marcas e lesões: aluno novo com sessão, exercício novo e chamada pela API.
import { randomUUID } from 'node:crypto';
import { newToken } from '../../src/platform/crypto/token.js';
import { api } from '../support/app.js';
import { newLinkedAthlete } from '../consent/gate-helpers.js';
import type { ConsentWorld } from '../consent/world.js';

export interface Student {
  id: string;
  token: string;
  /** Decisão do aluno pela rota 39. */
  decide(kind: string, decision: 'granted' | 'declined' | 'revoked', extra?: object): ReturnType<typeof api<any>>;
}

/** Aluno novo da equipe A, com sessão própria, vinculado ao treinador principal (ou sem vínculo com `coachId: null`). */
export async function student(w: ConsentWorld, coachId: string | null = w.A.coachId): Promise<Student> {
  const id = await newLinkedAthlete(w, coachId);
  const { token, hash } = newToken(w.A.tenantId);
  await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [w.A.tenantId, id, hash]);
  return {
    id,
    token,
    decide: (kind, decision, extra = {}) => api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token, body: { kind, textVersion: 1, decision, ...extra } }),
  };
}

/** Exercício da equipe A (ou da base com `tenant: null`) com o tipo dado. */
export async function newExercise(w: ConsentWorld, o: { kind?: string; archived?: boolean; tenant?: string | null; name?: string } = {}): Promise<string> {
  const key = randomUUID().replace(/-/g, '').slice(0, 12);
  const tenant = o.tenant === undefined ? w.A.tenantId : o.tenant;
  const name = o.name ?? `Exercício ${key}`;
  const r = await w.admin.query(
    `INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions, archived_at)
     VALUES ($1, $2, $3, $4, 'squat', $5, $6, ARRAY['knee'], $7) RETURNING id`,
    [tenant, `ex_${key}`, name, `${name.toLowerCase()} ${key}`, o.kind ?? 'strength', `ex ${key.replace(/[0-9]/g, 'a')} execucao`, o.archived ? new Date() : null],
  );
  return r.rows[0].id as string;
}

export const rows = async (w: ConsentWorld, sql: string, p: unknown[] = []) => (await w.admin.query(sql, p)).rows;
/** Corpo de erro sem o requestId, que muda a cada chamada. */
export const errBody = (r: { status: number; body: any }) => ({ status: r.status, code: r.body?.error?.code, details: r.body?.error?.details, message: r.body?.error?.message });
