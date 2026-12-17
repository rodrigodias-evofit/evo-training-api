/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Ambiente comum dos testes de turmas, WOD e quadro: duas equipes, a API no ar e as portas do aluno trocadas por versões de teste.
import type { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { AthleteEquipmentReader, BoardOptInReader } from '../../src/modules/wods/index.js';
import { newToken } from '../../src/platform/crypto/token.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, testPasswordHash, type TeamSeed } from '../support/seed-full.js';

/** Porta do quadro de teste: o teste decide quem ativou "aparecer no quadro". */
export class FakeBoardOptIn extends BoardOptInReader {
  readonly on = new Set<string>();
  optedIn(ids: readonly string[]): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(ids.filter((id) => this.on.has(id))));
  }
}
/** Porta de equipamento de teste: o teste decide o que cada aluno tem. */
export class FakeEquipment extends AthleteEquipmentReader {
  readonly owned = new Map<string, Set<string>>();
  equipmentOf(ids: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    return Promise.resolve(new Map(ids.map((id) => [id, this.owned.get(id) ?? new Set<string>()])));
  }
}

export interface Env {
  td: TestDatabase;
  admin: pg.Client;
  app: INestApplication;
  A: TeamSeed;
  B: TeamSeed;
  optIn: FakeBoardOptIn;
  equipment: FakeEquipment;
  get(path: string, token: string): Promise<{ status: number; body: any; text: string }>;
  send(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, token: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any; text: string }>;
  close(): Promise<void>;
}

/** `real: true` usa as leituras de verdade da ficha, sem as portas de teste. */
export async function setup(label: string, real = false): Promise<Env> {
  const td = await createTestDatabase(label, { catalog: true });
  const admin = await connect(td.adminUrl);
  const { teamA: A, teamB: B } = await seedFull(td.adminUrl);
  const optIn = new FakeBoardOptIn();
  const equipment = new FakeEquipment();
  const app = await createTestApp({
    appUrl: td.appUrl, opsUrl: td.opsUrl,
    overrides: real ? [] : [[BoardOptInReader, optIn], [AthleteEquipmentReader, equipment]],
  });
  return {
    td, admin, app, A, B, optIn, equipment,
    get: (path, token) => api<any>(app, 'GET', path, { token }),
    send: (method, path, token, body, headers) => api<any>(app, method, path, { token, body, headers }),
    async close() {
      await app?.close();
      await admin?.end();
      await td?.drop();
    },
  };
}

export interface Person { id: string; token: string; name: string }
/** Aluno novo da equipe, com sessão aberta e, se vier `coachId`, vínculo ativo com esse treinador. */
export async function newAthlete(admin: pg.Client, team: TeamSeed, name: string, coachId: string | null = team.coachId): Promise<Person> {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, $4, $5, true, '1990-01-01')`,
    [id, team.tenantId, `${id}@exemplo.test`, name, await testPasswordHash()],
  );
  const { token, hash } = newToken(team.tenantId);
  await admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [team.tenantId, id, hash]);
  if (coachId) await admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [team.tenantId, id, coachId, team.adminId]);
  return { id, token, name };
}

export type MovementIn = Partial<{
  exerciseId: string; reps: number | null; durationSec: number | null; distanceM: number | null; calories: number | null;
  rxText: string | null; scaledExerciseId: string | null; scaledText: string | null;
}>;
export const movement = (exerciseId: string, over: MovementIn = {}) => ({
  exerciseId, reps: 10, durationSec: null, distanceM: null, calories: null, rxText: null, scaledExerciseId: null, scaledText: null, ...over,
});
export const noParams = { minutes: null, rounds: null, step: null, everyMin: null, times: null };
/** Corpo válido de WOD: For Time, solo, sem turma, um bloco com os movimentos dados. */
export function wodBody(movements: Array<ReturnType<typeof movement>>, over: Record<string, unknown> = {}) {
  return {
    title: 'WOD de Teste', format: 'for_time', formatParams: noParams, timeCapSec: null, modality: 'solo', pairSplit: null,
    cohortId: null, notes: null, blocks: [{ title: null, description: null, movements }], ...over,
  };
}

/** Soma de verificação das linhas de um WOD, dos blocos e dos movimentos, para provar que nada mudou. */
export async function wodChecksum(admin: pg.Client, wodId: string): Promise<string> {
  const q = await admin.query(
    `SELECT (SELECT coalesce(string_agg(w::text, '|' ORDER BY w.id), '') FROM wods w WHERE w.id = $1)
         || (SELECT coalesce(string_agg(b::text, '|' ORDER BY b.id), '') FROM wod_blocks b WHERE b.wod_id = $1)
         || (SELECT coalesce(string_agg(m::text, '|' ORDER BY m.id), '') FROM wod_movements m JOIN wod_blocks b ON b.id = m.block_id WHERE b.wod_id = $1) AS s`,
    [wodId],
  );
  return createHash('sha256').update(q.rows[0].s as string).digest('hex');
}

/** Roda `fn` numa conexão do papel `app` com a equipe do contexto definida, e sempre desfaz no fim. */
export async function asApp<T>(appUrl: string, tenantId: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = await connect(appUrl);
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    return await fn(c);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    await c.end();
  }
}
/** Executa uma instrução num ponto de salvamento e devolve o código do erro do PostgreSQL, ou 'ok' se passou. */
export async function attempt(c: pg.Client, sql: string, params: unknown[] = []): Promise<string> {
  await c.query('SAVEPOINT s');
  try {
    await c.query(sql, params);
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'erro';
  } finally {
    await c.query('ROLLBACK TO s');
  }
}
