/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Apoio dos testes da HIST-ET-026 (álbum de evolução). Usa o mundo da HIST-ET-023 (test/media/support.ts): API inteira, armazenamento em pasta
// temporária e relógio ajustável. Toda imagem vem de test/support/fake-image.ts (nenhuma foto real). Pessoas fictícias.
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { newToken } from '../../../src/platform/crypto/token.js';
import { api } from '../../support/app.js';
import { gradientJpeg } from '../../support/fake-image.js';
import { grantConsent, type TeamSeed } from '../../support/seed-full.js';
import { freeUploads, upload, type MediaWorld } from '../../media/support.js';

export interface Person { id: string; token: string; t: TeamSeed }

/** Aceite no texto vigente de cada tipo (como evo_migrator). */
export async function grant(w: MediaWorld, who: { id: string; t: TeamSeed }, kind: string, decision: 'granted' | 'declined' | 'revoked' = 'granted'): Promise<void> {
  const v = (await w.admin.query('SELECT max(version)::int AS v FROM consent_texts WHERE kind = $1', [kind])).rows[0].v as number;
  await grantConsent(w.admin, who.t.tenantId, who.id, kind, decision, v);
}

/** Sessão nova de um usuário existente. */
export async function sessionFor(w: MediaWorld, t: TeamSeed, userId: string): Promise<string> {
  const { token, hash } = newToken(t.tenantId);
  await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [t.tenantId, userId, hash]);
  return token;
}

/** Aluno novo (fictício), vinculado ao treinador da equipe (salvo `link: false`), com sessão própria e as autorizações pedidas no texto vigente. */
export async function athlete(w: MediaWorld, o: { t?: TeamSeed; consents?: string[]; link?: boolean } = {}): Promise<Person> {
  const t = o.t ?? w.A;
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo', 'x', true, '1990-01-01')`, [id, t.tenantId, `${id}@exemplo.test`]);
  if (o.link !== false) await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, id, t.coachId, t.adminId]);
  await w.admin.query(`INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, 'terms', 1), ($1, $2, 'privacy', 1)`, [t.tenantId, id]);
  const token = await sessionFor(w, t, id);
  const p = { id, token, t };
  for (const k of o.consents ?? ['album']) await grant(w, p, k);
  return p;
}

/** Treinador novo da equipe (sem vínculo com ninguém), com sessão própria. */
export async function coach(w: MediaWorld, t: TeamSeed = w.A): Promise<Person> {
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_coach) VALUES ($1, $2, $3, 'Treinador Exemplo', 'x', true)`, [id, t.tenantId, `${id}@exemplo.test`]);
  await w.admin.query(`INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version) VALUES ($1, $2, 'terms', 1), ($1, $2, 'privacy', 1)`, [t.tenantId, id]);
  return { id, token: await sessionFor(w, t, id), t };
}

/** Rota 88 com `purpose=album`. Devolve a resposta inteira. */
export async function sendAlbum(w: MediaWorld, token: string, fields: Record<string, string> = {}) {
  freeUploads(w);
  return upload(w, token, await gradientJpeg(), { purpose: 'album', angle: 'front', takenOn: '2026-11-04', ...fields });
}

/** Sobe uma foto de álbum e devolve o id. */
export async function albumPhoto(w: MediaWorld, p: Person, angle = 'front', takenOn = '2026-11-04'): Promise<string> {
  const r = await sendAlbum(w, p.token, { angle, takenOn });
  if (r.status !== 201) throw new Error(`upload de álbum respondeu ${r.status}: ${r.text.slice(0, 200)}`);
  return r.body.id as string;
}

export const listAlbum = (w: MediaWorld, token: string, who = 'me', query = '') => api<any>(w.app, 'GET', `/v1/athletes/${who}/album${query}`, { token });
export const compareAlbum = (w: MediaWorld, token: string, a: string, b: string) => api<any>(w.app, 'GET', `/v1/athletes/me/album/compare?a=${a}&b=${b}`, { token });
export const deleteAlbum = (w: MediaWorld, token: string, ids?: string[]) =>
  api<any>(w.app, 'DELETE', `/v1/athletes/me/album${ids ? `?ids=${ids.join(',')}` : ''}`, { token });

export const errOf = (r: { status: number; body: any }) => [r.status, r.body?.error?.code, r.body?.error?.details?.[0]?.kinds];

/** Arquivos guardados na pasta do armazenamento (contagem, para provar que nada foi gravado). */
export async function storedFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(join(d, e.name));
      else out.push(join(d, e.name));
    }
  };
  await walk(dir);
  return out;
}

/**
 * A tabela `body_measurements` é da HIST-ET-025, que corre em paralelo. Até a junção, o teste a cria com o mesmo SQL da história (só se ela
 * não existir). Depois da junção a migração da 025 já a criou e esta função não faz nada.
 */
export async function ensureMeasurementsTable(w: MediaWorld): Promise<void> {
  const exists = (await w.admin.query(`SELECT to_regclass('body_measurements') IS NOT NULL AS ok`)).rows[0].ok as boolean;
  if (exists) return;
  await w.admin.query(`
    CREATE TABLE body_measurements (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      tenant_id uuid NOT NULL,
      created_at timestamptz(3) NOT NULL DEFAULT now(),
      client_rev int NOT NULL DEFAULT 1,
      deleted_at timestamptz(3),
      received_at timestamptz(3) NOT NULL DEFAULT now(),
      athlete_id uuid NOT NULL,
      measured_on date NOT NULL,
      weight_kg numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 20 AND 400),
      waist_cm numeric(4,1) CHECK (waist_cm BETWEEN 10 AND 300),
      hip_cm numeric(4,1) CHECK (hip_cm BETWEEN 10 AND 300),
      chest_cm numeric(4,1) CHECK (chest_cm BETWEEN 10 AND 300),
      arm_cm numeric(4,1) CHECK (arm_cm BETWEEN 10 AND 300),
      thigh_cm numeric(4,1) CHECK (thigh_cm BETWEEN 10 AND 300),
      UNIQUE (tenant_id, id),
      FOREIGN KEY (tenant_id, athlete_id) REFERENCES users (tenant_id, id)
    );
    CREATE INDEX body_measurements_athlete_date ON body_measurements (athlete_id, measured_on DESC);
    SELECT evo_enable_tenant_rls('body_measurements', 'crud');`);
}

/** Medida gravada por SQL (como evo_migrator), com `received_at` controlado. */
export async function insertMeasurement(w: MediaWorld, p: Person, measuredOn: string, weightKg: number, receivedAt: string, waistCm: number | null = null): Promise<string> {
  const r = await w.admin.query(
    `INSERT INTO body_measurements (tenant_id, athlete_id, measured_on, weight_kg, waist_cm, received_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [p.t.tenantId, p.id, measuredOn, weightKg, waistCm, receivedAt],
  );
  return r.rows[0].id as string;
}

/** Linhas de `access.photo_view` do aluno (todas as finalidades). */
export const photoViews = async (w: MediaWorld, athleteId: string): Promise<Array<{ actor_user_id: string; subject_user_id: string; meta: any }>> =>
  (await w.admin.query(`SELECT actor_user_id, subject_user_id, meta FROM audit_log WHERE action = 'access.photo_view' AND subject_user_id = $1 ORDER BY occurred_at, id`, [athleteId])).rows;
