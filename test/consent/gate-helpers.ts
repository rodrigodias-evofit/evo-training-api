// Ajudas dos testes do gate: chamar o AccessGate direto, com ator e equipe no contexto, e criar alunos isolados.
import { randomUUID } from 'node:crypto';
import { AccessGate } from '../../src/modules/access/index.js';
import { Db } from '../../src/platform/db/index.js';
import { als, type Actor } from '../../src/platform/tenancy/index.js';
import { grantConsent } from '../support/seed-full.js';
import type { ConsentWorld } from './world.js';

export const actorOf = (userId: string, roles: Partial<Actor['roles']>): Actor => ({ userId, sessionId: randomUUID(), roles: { admin: false, coach: false, athlete: false, ...roles } });

/** Roda `fn` como se fosse uma requisição do ator na equipe, sem transação aberta. */
export function asActor<T>(w: ConsentWorld, tenantId: string, actor: Actor, fn: () => Promise<T>): Promise<T> {
  return als.run({ requestId: randomUUID(), tenantId, actor, inTx: false, http: { method: 'GET', route: '/teste/:id' } }, fn);
}
export const inTx = <T>(w: ConsentWorld, fn: () => Promise<T>): Promise<T> => w.app.get(Db).transaction(fn);
export const gateOf = (w: ConsentWorld) => w.app.get(AccessGate);

/** Aluno novo da equipe A, vinculado ao treinador dado (ou sem vínculo). */
export async function newLinkedAthlete(w: ConsentWorld, coachId: string | null = w.A.coachId): Promise<string> {
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo', 'x', true, '1990-01-01')`, [id, w.A.tenantId, `${id}@exemplo.test`]);
  if (coachId) await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [w.A.tenantId, id, coachId, w.A.adminId]);
  return id;
}
export const grant = (w: ConsentWorld, athleteId: string, ...kinds: string[]) => Promise.all(kinds.map((k) => grantConsent(w.admin, w.A.tenantId, athleteId, k)));
export const revokeRow = (w: ConsentWorld, athleteId: string, kind: string) => grantConsent(w.admin, w.A.tenantId, athleteId, kind, 'revoked');
export const auditRows = async (w: ConsentWorld, athleteId: string, action: string) =>
  (await w.admin.query('SELECT meta, actor_kind, actor_user_id, tenant_id FROM audit_log WHERE subject_user_id = $1 AND action = $2 ORDER BY occurred_at, id', [athleteId, action])).rows;
