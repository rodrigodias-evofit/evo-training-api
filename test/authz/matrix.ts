// Matriz de autorização: rota x persona. Uma rota autenticada nova no contrato sem linha aqui reprova o authz-matrix.spec.
import { randomUUID } from 'node:crypto';

export type Persona = 'anon' | 'admin' | 'coach' | 'athlete' | 'adminCoach' | 'otherCoach' | 'otherTeamAdmin';
export const PERSONAS: Persona[] = ['anon', 'admin', 'coach', 'athlete', 'adminCoach', 'otherCoach', 'otherTeamAdmin'];
const TEAM_A: Persona[] = ['admin', 'coach', 'athlete', 'adminCoach', 'otherCoach'];

/** O que a linha precisa do cenário. `fresh` cria dado novo no banco para cada chamada (rotas que mudam estado). */
export interface World {
  teamAId: string;
  athleteId: string; // aluno da equipe A, vinculado ao `coach`
  coachId: string;
  /** Token de um usuário novo, com os mesmos papéis e a mesma equipe da persona: a chamada pode revogar as sessões dele sem afetar o cenário. */
  freshToken(p: Persona): Promise<string>;
  /** Aluno novo da equipe A, sem vínculo. */
  newAthlete(): Promise<string>;
  /** Exercício da equipe A, para leitura. */
  exerciseId: string;
  /** Exercício novo da equipe A, para as rotas que mudam estado. */
  newExercise(): Promise<string>;
  /** Aluno novo da equipe A, vinculado ao `coach`, com a autorização `health` concedida (e uma lesão ativa se pedido), com token próprio. */
  healthAthlete(withInjury?: boolean): Promise<{ id: string; token: string; injuryId: string | null }>;
}

export interface Request {
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  token?: string; // se vier, vale no lugar do token da persona
}

export interface RouteCase {
  n: number;
  /** Chave da rota no contrato: "MÉTODO /caminho/{param}". */
  contract: string;
  method: string;
  build(w: World, p: Persona): Promise<Request> | Request;
  /** Status esperado por persona. Nenhuma persona fica de fora. */
  expect: Record<Persona, number>;
}

const idem = () => ({ 'idempotency-key': randomUUID() });
const only = (allowed: Persona[], ok: number, deny = 403, other: Partial<Record<Persona, number>> = {}): Record<Persona, number> => {
  const out = {} as Record<Persona, number>;
  for (const p of PERSONAS) out[p] = p === 'anon' ? 401 : allowed.includes(p) ? ok : deny;
  return Object.assign(out, other);
};
const everyone = (ok: number) => only([...TEAM_A, 'otherTeamAdmin'], ok);
const adminsOnly = (ok: number, other: Partial<Record<Persona, number>> = {}) => only(['admin', 'adminCoach', 'otherTeamAdmin'], ok, 403, other);

const GHOST = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'; // UUID que não existe em nenhuma equipe
const COACHES: Persona[] = ['coach', 'adminCoach', 'otherCoach']; // quem tem o papel de treinador
/** Corpo válido de WOD (um movimento de 10 repetições, sem turma). */
const wodBody = (exerciseId: string) => ({
  title: 'WOD da Matriz', format: 'for_time', formatParams: { minutes: null, rounds: null, step: null, everyMin: null, times: null },
  timeCapSec: null, modality: 'solo', pairSplit: null, cohortId: null, notes: null,
  blocks: [{ title: null, description: null, movements: [{ exerciseId, reps: 10, durationSec: null, distanceM: null, calories: null, rxText: null, scaledExerciseId: null, scaledText: null }] }],
});

export const routeCases: RouteCase[] = [
  { n: 2, contract: 'POST /v1/auth/logout', method: 'POST', build: async (w, p) => ({ path: '/v1/auth/logout', token: p === 'anon' ? undefined : await w.freshToken(p) }), expect: everyone(204) },
  { n: 7, contract: 'GET /v1/me', method: 'GET', build: () => ({ path: '/v1/me' }), expect: everyone(200) },
  { n: 9, contract: 'POST /v1/me/password', method: 'POST', build: () => ({ path: '/v1/me/password', body: {} }), expect: everyone(400) },
  { n: 10, contract: 'GET /v1/me/sessions', method: 'GET', build: () => ({ path: '/v1/me/sessions' }), expect: everyone(200) },
  { n: 11, contract: 'DELETE /v1/me/sessions', method: 'DELETE', build: async (w, p) => ({ path: '/v1/me/sessions', token: p === 'anon' ? undefined : await w.freshToken(p) }), expect: everyone(204) },
  { n: 12, contract: 'DELETE /v1/me/sessions/{sessionId}', method: 'DELETE', build: () => ({ path: `/v1/me/sessions/${GHOST}` }), expect: everyone(404) },
  { n: 13, contract: 'GET /v1/me/terms', method: 'GET', build: () => ({ path: '/v1/me/terms' }), expect: everyone(200) },
  { n: 14, contract: 'POST /v1/me/terms-acceptances', method: 'POST', build: () => ({ path: '/v1/me/terms-acceptances', body: {} }), expect: everyone(400) },
  { n: 15, contract: 'GET /v1/team', method: 'GET', build: () => ({ path: '/v1/team' }), expect: everyone(200) },
  { n: 16, contract: 'PATCH /v1/team', method: 'PATCH', build: () => ({ path: '/v1/team', body: {} }), expect: adminsOnly(400) },
  { n: 17, contract: 'GET /v1/team/users', method: 'GET', build: () => ({ path: '/v1/team/users' }), expect: adminsOnly(200) },
  // Mudança vazia de status: não altera nada. Administrador de outra equipe não enxerga o usuário.
  { n: 18, contract: 'PATCH /v1/team/users/{userId}', method: 'PATCH', build: (w) => ({ path: `/v1/team/users/${w.athleteId}`, body: { status: 'active' } }), expect: adminsOnly(200, { otherTeamAdmin: 404 }) },
  { n: 19, contract: 'POST /v1/team/invites', method: 'POST', build: () => ({ path: '/v1/team/invites', body: {}, headers: idem() }), expect: adminsOnly(400) },
  { n: 20, contract: 'GET /v1/team/invites', method: 'GET', build: () => ({ path: '/v1/team/invites' }), expect: adminsOnly(200) },
  { n: 21, contract: 'POST /v1/team/invites/{inviteId}/resend', method: 'POST', build: () => ({ path: `/v1/team/invites/${GHOST}/resend`, headers: idem() }), expect: adminsOnly(404) },
  { n: 22, contract: 'DELETE /v1/team/invites/{inviteId}', method: 'DELETE', build: () => ({ path: `/v1/team/invites/${GHOST}` }), expect: adminsOnly(404) },
  {
    n: 23, contract: 'PUT /v1/team/athletes/{athleteId}/coach', method: 'PUT',
    build: async (w) => ({ path: `/v1/team/athletes/${await w.newAthlete()}/coach`, body: { coachId: w.coachId } }),
    // Administrador de outra equipe: o aluno novo é da equipe A, então 404.
    expect: adminsOnly(200, { otherTeamAdmin: 404 }),
  },
  // Só administrador; a consulta é da equipe do token (o administrador da B vê só a B).
  { n: 25, contract: 'GET /v1/team/audit', method: 'GET', build: () => ({ path: '/v1/team/audit' }), expect: adminsOnly(200) },
  { n: 27, contract: 'GET /v1/athletes', method: 'GET', build: () => ({ path: '/v1/athletes' }), expect: only(['admin', 'coach', 'adminCoach', 'otherCoach', 'otherTeamAdmin'], 200) },
  // O gate decide: administrador vê todos; treinador vinculado vê o seu; o aluno vê a si; treinador sem vínculo 403; outra equipe 404.
  { n: 28, contract: 'GET /v1/athletes/{athleteId}', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}` }), expect: only(['admin', 'coach', 'athlete', 'adminCoach'], 200, 403, { otherTeamAdmin: 404 }) },
  // Catálogo (HIST-ET-009): leitura para todos; escrita para administrador e treinador (o catálogo é da equipe, não de um treinador).
  { n: 40, contract: 'GET /v1/catalog/meta', method: 'GET', build: () => ({ path: '/v1/catalog/meta' }), expect: everyone(200) },
  { n: 41, contract: 'GET /v1/catalog/exercises', method: 'GET', build: () => ({ path: '/v1/catalog/exercises?limit=5' }), expect: everyone(200) },
  { n: 42, contract: 'GET /v1/catalog/exercises/{id}', method: 'GET', build: (w) => ({ path: `/v1/catalog/exercises/${w.exerciseId}` }), expect: only([...TEAM_A], 200, 403, { otherTeamAdmin: 404 }) },
  {
    n: 43, contract: 'POST /v1/catalog/exercises', method: 'POST',
    build: () => ({ path: '/v1/catalog/exercises', body: { namePt: `Exercício da Matriz ${randomUUID().slice(0, 8)}`, patternCode: 'core', kind: 'accessory', stressRegions: ['lower_back'], equipment: [] } }),
    expect: only(['admin', 'coach', 'adminCoach', 'otherCoach', 'otherTeamAdmin'], 201),
  },
  { n: 44, contract: 'PATCH /v1/catalog/exercises/{id}', method: 'PATCH', build: async (w) => ({ path: `/v1/catalog/exercises/${await w.newExercise()}`, body: {} }), expect: only(['admin', 'coach', 'adminCoach', 'otherCoach'], 200, 403, { otherTeamAdmin: 404 }) },
  { n: 45, contract: 'DELETE /v1/catalog/exercises/{id}', method: 'DELETE', build: async (w) => ({ path: `/v1/catalog/exercises/${await w.newExercise()}` }), expect: only(['admin', 'coach', 'adminCoach', 'otherCoach'], 204, 403, { otherTeamAdmin: 404 }) },
  {
    n: 46, contract: 'PUT /v1/catalog/exercises/{id}/substitutes', method: 'PUT',
    build: async (w) => ({ path: `/v1/catalog/exercises/${await w.newExercise()}/substitutes`, body: { substitutes: [] } }),
    expect: only(['admin', 'coach', 'adminCoach', 'otherCoach'], 200, 403, { otherTeamAdmin: 404 }),
  },
  { n: 37, contract: 'GET /v1/consents/texts', method: 'GET', build: () => ({ path: '/v1/consents/texts' }), expect: everyone(200) },
  { n: 38, contract: 'GET /v1/athletes/me/consents', method: 'GET', build: () => ({ path: '/v1/athletes/me/consents' }), expect: only(['athlete'], 200) },
  // Só o aluno decide: recusar bodyfat é idempotente e não depende da chave desligada.
  { n: 39, contract: 'POST /v1/athletes/me/consents', method: 'POST', build: () => ({ path: '/v1/athletes/me/consents', body: { kind: 'bodyfat', textVersion: 1, decision: 'declined' } }), expect: only(['athlete'], 200) },
  // Ficha, marcas e lesões (HIST-ET-011). O gate decide: administrador lê a ficha e nunca escreve; só o treinador vinculado ou o próprio aluno chegam a marcas e lesões.
  { n: 29, contract: 'GET /v1/athletes/{athleteId}/profile', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/profile` }), expect: only(['admin', 'coach', 'athlete', 'adminCoach'], 200, 403, { otherTeamAdmin: 404 }) },
  {
    n: 30, contract: 'PUT /v1/athletes/{athleteId}/profile', method: 'PUT',
    build: (w) => ({ path: `/v1/athletes/${w.athleteId}/profile`, body: { goal: 'general', level: null, daysPerWeek: 3, minutesPerSession: null, equipment: ['band'] } }),
    expect: only(['coach'], 200),
  },
  { n: 31, contract: 'GET /v1/athletes/{athleteId}/marks', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/marks` }), expect: only(['coach', 'athlete'], 200) },
  {
    n: 32, contract: 'PUT /v1/athletes/{athleteId}/marks/{exerciseId}', method: 'PUT',
    build: (w) => ({ path: `/v1/athletes/${w.athleteId}/marks/${w.exerciseId}`, body: { oneRmKg: 100, measuredOn: '2026-01-05', source: 'tested' } }),
    expect: only(['coach', 'athlete'], 200),
  },
  // Lesão: o aluno de teste tem a autorização `health` (sem ela, o treinador recebe CONSENT_REQUIRED). O aluno entra por `me` com o token do aluno novo.
  {
    n: 33, contract: 'GET /v1/athletes/{athleteId}/injuries', method: 'GET',
    build: async (w, p) => { const a = await w.healthAthlete(); return p === 'athlete' ? { path: '/v1/athletes/me/injuries', token: a.token } : { path: `/v1/athletes/${a.id}/injuries` }; },
    expect: only(['coach', 'athlete'], 200),
  },
  {
    n: 34, contract: 'POST /v1/athletes/{athleteId}/injuries', method: 'POST',
    build: async (w, p) => {
      const a = await w.healthAthlete();
      const body = { region: 'knee', startedOn: '2026-01-05' };
      return p === 'athlete' ? { path: '/v1/athletes/me/injuries', token: a.token, body } : { path: `/v1/athletes/${a.id}/injuries`, body };
    },
    expect: only(['coach', 'athlete'], 201),
  },
  {
    n: 35, contract: 'PATCH /v1/athletes/{athleteId}/injuries/{injuryId}', method: 'PATCH',
    build: async (w, p) => {
      const a = await w.healthAthlete(true);
      const body = { status: 'closed' };
      return p === 'athlete' ? { path: `/v1/athletes/me/injuries/${a.injuryId}`, token: a.token, body } : { path: `/v1/athletes/${a.id}/injuries/${a.injuryId}`, body };
    },
    expect: only(['coach', 'athlete'], 200),
  },
  { n: 36, contract: 'PUT /v1/athletes/me/preferences', method: 'PUT', build: () => ({ path: '/v1/athletes/me/preferences', body: { showOnBoard: true } }), expect: only(['athlete'], 204) },
  { n: 104, contract: 'GET /v1/features', method: 'GET', build: () => ({ path: '/v1/features' }), expect: everyone(200) },
  // Turmas, WOD e quadro (HIST-ET-021). Escrita só do treinador; o administrador lê só a lista de turmas; o aluno só o quadro.
  { n: 69, contract: 'GET /v1/cohorts', method: 'GET', build: () => ({ path: '/v1/cohorts' }), expect: only(['admin', 'coach', 'adminCoach', 'otherCoach', 'otherTeamAdmin'], 200) },
  {
    n: 70, contract: 'POST /v1/cohorts', method: 'POST',
    build: () => ({ path: '/v1/cohorts', body: { name: `Turma da Matriz ${randomUUID().slice(0, 8)}`, athleteIds: [] } }),
    expect: only(COACHES, 201),
  },
  { n: 71, contract: 'PATCH /v1/cohorts/{cohortId}', method: 'PATCH', build: () => ({ path: `/v1/cohorts/${GHOST}`, body: { name: 'Nova' } }), expect: only(COACHES, 404) },
  { n: 72, contract: 'PUT /v1/cohorts/{cohortId}/members', method: 'PUT', build: () => ({ path: `/v1/cohorts/${GHOST}/members`, body: { athleteIds: [] } }), expect: only(COACHES, 404) },
  { n: 73, contract: 'DELETE /v1/cohorts/{cohortId}', method: 'DELETE', build: () => ({ path: `/v1/cohorts/${GHOST}` }), expect: only(COACHES, 404) },
  { n: 74, contract: 'GET /v1/wods', method: 'GET', build: () => ({ path: '/v1/wods' }), expect: only(COACHES, 200) },
  { n: 75, contract: 'POST /v1/wods', method: 'POST', build: (w) => ({ path: '/v1/wods', body: wodBody(w.exerciseId) }), expect: only(COACHES, 201) },
  { n: 76, contract: 'GET /v1/wods/{wodId}', method: 'GET', build: () => ({ path: `/v1/wods/${GHOST}` }), expect: only(COACHES, 404) },
  { n: 77, contract: 'PUT /v1/wods/{wodId}', method: 'PUT', build: (w) => ({ path: `/v1/wods/${GHOST}`, body: wodBody(w.exerciseId) }), expect: only(COACHES, 404) },
  { n: 78, contract: 'POST /v1/wods/{wodId}/publish', method: 'POST', build: () => ({ path: `/v1/wods/${GHOST}/publish`, body: {}, headers: idem() }), expect: only(COACHES, 404) },
  { n: 79, contract: 'POST /v1/wods/{wodId}/duplicate', method: 'POST', build: () => ({ path: `/v1/wods/${GHOST}/duplicate` }), expect: only(COACHES, 404) },
  { n: 80, contract: 'GET /v1/wods/{wodId}/board', method: 'GET', build: () => ({ path: `/v1/wods/${GHOST}/board` }), expect: only([...COACHES, 'athlete'], 404) },
];

/**
 * Rotas autenticadas do contrato que ainda respondem 501. Vazia desde a HIST-ET-007 (rota 25 implementada).
 * Uma rota nova que nasça com 501 entra aqui; o spec reprova se ela passar a responder outra coisa sem sair da lista.
 */
export const pendingUntil007: Array<{ n: number; contract: string; method: string; path: string; as: Persona }> = [];

/** Rotas do sprint 2 que ainda respondem 501. Vazia desde a HIST-ET-011 (rotas 29 a 36 implementadas). */
export const pendingS2: string[] = [];
