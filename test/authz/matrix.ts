// Matriz de autorização: rota x persona. Uma rota autenticada nova no contrato sem linha aqui reprova o authz-matrix.spec.
import { randomUUID } from 'node:crypto';
import { TEST_PASSWORD } from '../support/seed-full.js';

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
  /** Semana nova do aluno da equipe A (dias 1 a 7 vazios), em datas distintas entre si, com a versão no estado pedido. */
  /** Deixa a ficha do aluno da equipe A completa (outras linhas da matriz a alteram). */
  completeProfile(): Promise<void>;
  newWeek(state: 'draft' | 'in_review' | 'published'): Promise<{ weekId: string; versionId: string }>;
  /** Sessão do aluno da equipe A (HIST-ET-018). */
  sessionId: string;
  /** Alerta de dor novo de um aluno novo da equipe A, vinculado ao `coach`, com a autorização `health` concedida. */
  newPainAlert(): Promise<string>;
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
  { n: 26, contract: 'GET /v1/audit/export.csv', method: 'GET', build: () => ({ path: '/v1/audit/export.csv?from=2027-01-01&to=2027-01-31' }), expect: adminsOnly(200) }, // HIST-ET-028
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
  // HIST-ET-012: uso de IA da equipe (administrador) e pedido de IA (só o treinador que pediu; id inexistente: 404 para quem pode ver a rota).
  { n: 24, contract: 'GET /v1/team/ai-usage', method: 'GET', build: () => ({ path: '/v1/team/ai-usage' }), expect: adminsOnly(200) },
  // Semana de treino (HIST-ET-013). Rotas por aluno: o gate decide (treinador sem vínculo: 403). Rotas por versão: quem não tem vínculo recebe 404.
  { n: 47, contract: 'GET /v1/athletes/{athleteId}/weeks/intent-options', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/weeks/intent-options` }), expect: only(['coach'], 200) },
  {
    n: 48, contract: 'POST /v1/athletes/{athleteId}/weeks', method: 'POST',
    build: async (w) => { await w.completeProfile(); return { path: `/v1/athletes/${w.athleteId}/weeks`, body: { startDate: '2027-06-07', intent: 'progredir', startedFrom: 'empty', restrictionConfirmed: true }, headers: idem() }; },
    expect: only(['coach'], 202),
  },
  { n: 49, contract: 'GET /v1/athletes/{athleteId}/weeks', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/weeks` }), expect: only(['coach', 'athlete'], 200) },
  {
    n: 50, contract: 'GET /v1/week-versions/{versionId}', method: 'GET',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('published')).versionId}` }),
    expect: only(['coach', 'athlete'], 200, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  {
    n: 55, contract: 'POST /v1/week-versions/{versionId}/submit', method: 'POST',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('draft')).versionId}/submit`, body: {} }),
    expect: only(['coach'], 200, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  {
    n: 58, contract: 'DELETE /v1/week-versions/{versionId}', method: 'DELETE',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('draft')).versionId}` }),
    expect: only(['coach'], 204, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  // HIST-ET-014 (revisão da semana): treinador vinculado; adminCoach e otherCoach não têm vínculo (404); admin e aluno: 403.
  {
    n: 51, contract: 'PUT /v1/week-versions/{versionId}/content', method: 'PUT',
    build: async (w) => {
      const { versionId } = await w.newWeek('draft');
      return { path: `/v1/week-versions/${versionId}/content`, body: { days: [] }, headers: { 'if-match': '1' } };
    },
    expect: only(['coach'], 200, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  {
    n: 52, contract: 'POST /v1/week-versions/{versionId}/validate', method: 'POST',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('draft')).versionId}/validate`, body: {} }),
    expect: only(['coach'], 200, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  {
    n: 53, contract: 'GET /v1/week-versions/{versionId}/diff', method: 'GET',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('draft')).versionId}/diff` }),
    expect: only(['coach'], 200, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  {
    // Sem item pendente na semana nova, a persona com vínculo recebe 404 (item que não é da versão) depois de passar pelo vínculo: 404 também prova que a decisão não gravou.
    n: 54, contract: 'PUT /v1/week-versions/{versionId}/change-decisions', method: 'PUT',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('draft')).versionId}/change-decisions`, body: { decisions: [{ itemId: GHOST, decision: 'confirm' }] } }),
    expect: only(['coach'], 404, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  // HIST-ET-015: aprovar (o aluno de teste não tem `health`: a caixa de restrição vem marcada), nova versão e semana do aluno (só o aluno).
  {
    n: 56, contract: 'POST /v1/week-versions/{versionId}/approve', method: 'POST',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('draft')).versionId}/approve`, body: { confirmedWarnings: [], restrictionConfirmed: true }, headers: idem() }),
    expect: only(['coach'], 200, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  {
    n: 57, contract: 'POST /v1/week-versions/{versionId}/new-version', method: 'POST',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('published')).versionId}/new-version`, body: {}, headers: idem() }),
    expect: only(['coach'], 201, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  { n: 62, contract: 'GET /v1/athletes/me/weeks/current', method: 'GET', build: () => ({ path: '/v1/athletes/me/weeks/current' }), expect: only(['athlete'], 200) },
  // HIST-ET-017: PDF da semana. A 59 cria o artefato (só versão publicada); a 60 com meta=1 sempre responde o estado.
  {
    n: 59, contract: 'POST /v1/week-versions/{versionId}/pdf', method: 'POST',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('published')).versionId}/pdf`, body: {}, headers: idem() }),
    expect: only(['coach'], 202, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  {
    n: 60, contract: 'GET /v1/week-versions/{versionId}/pdf', method: 'GET',
    build: async (w) => ({ path: `/v1/week-versions/${(await w.newWeek('published')).versionId}/pdf?meta=1` }),
    expect: only(['coach', 'athlete'], 200, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  { n: 61, contract: 'GET /v1/ai-requests/{requestId}', method: 'GET', build: () => ({ path: `/v1/ai-requests/${GHOST}` }), expect: only(['coach', 'adminCoach', 'otherCoach'], 404) },
  // Treino do aluno (HIST-ET-018). Pacote e lote: só o aluno. Sessões: o aluno dono ou o treinador vinculado; quem não tem vínculo recebe 404 (corpo igual ao de id inexistente).
  { n: 63, contract: 'GET /v1/athletes/me/offline-pack', method: 'GET', build: () => ({ path: '/v1/athletes/me/offline-pack' }), expect: only(['athlete'], 200) },
  {
    n: 64, contract: 'POST /v1/sync/batch', method: 'POST',
    build: () => ({ path: '/v1/sync/batch', body: { ops: [{ seq: 0, entity: 'meal', id: GHOST, rev: 1, deleted: false, data: {} }] } }), // entidade sem tratador: 200 com ENTITY_UNSUPPORTED
    expect: only(['athlete'], 200),
  },
  { n: 65, contract: 'GET /v1/athletes/{athleteId}/sessions', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/sessions` }), expect: only(['coach', 'athlete'], 200, 403, { adminCoach: 404, otherCoach: 404 }) },
  { n: 66, contract: 'GET /v1/sessions/{sessionId}', method: 'GET', build: (w) => ({ path: `/v1/sessions/${w.sessionId}` }), expect: only(['coach', 'athlete'], 200, 403, { adminCoach: 404, otherCoach: 404 }) },
  // A fila de dor mostra só o que o gate libera: treinador sem vínculo recebe lista vazia (200), nunca erro.
  { n: 67, contract: 'GET /v1/pain-alerts', method: 'GET', build: () => ({ path: '/v1/pain-alerts?unseen=true' }), expect: only(['coach', 'adminCoach', 'otherCoach'], 200) },
  {
    n: 68, contract: 'POST /v1/pain-alerts/{alertId}/seen', method: 'POST',
    build: async (w) => ({ path: `/v1/pain-alerts/${await w.newPainAlert()}/seen` }),
    expect: only(['coach'], 204, 403, { adminCoach: 404, otherCoach: 404 }),
  },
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
  // PDF do WOD e WOD do aluno (HIST-ET-022). PDF: treinador e aluno leem (WOD inexistente: 404), só o treinador pede; a lista é só do aluno.
  { n: 81, contract: 'GET /v1/wods/{wodId}/pdf', method: 'GET', build: () => ({ path: `/v1/wods/${GHOST}/pdf?meta=1` }), expect: only([...COACHES, 'athlete'], 404) },
  { n: 82, contract: 'POST /v1/wods/{wodId}/pdf', method: 'POST', build: () => ({ path: `/v1/wods/${GHOST}/pdf`, body: {}, headers: idem() }), expect: only(COACHES, 404) },
  { n: 83, contract: 'GET /v1/athletes/me/wods', method: 'GET', build: () => ({ path: '/v1/athletes/me/wods' }), expect: only(['athlete'], 200) },
  // HIST-ET-023: refeições e fotos. O treinador vinculado do seed não tem (a) `health`: 403 CONSENT_REQUIRED; sem vínculo, 403. A rota 90 (link assinado) fica fora.
  { n: 84, contract: 'GET /v1/athletes/{athleteId}/meals', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/meals` }), expect: only(['athlete'], 200) },
  { n: 85, contract: 'GET /v1/athletes/{athleteId}/meals/summary', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/meals/summary?date=2027-01-04` }), expect: only(['athlete'], 200) },
  // HIST-ET-024. Só o aluno passa pelo papel. Rota 86: com a chave `real_photo_ai` desligada (o padrão) o aluno recebe 403 FEATURE_DISABLED.
  // Rota 87: o aluno da matriz não tem (b) `meal_ai`, então recebe 403 CONSENT_REQUIRED. O caminho com chave e autorizações está em test/nutrition/analysis.
  { n: 86, contract: 'POST /v1/athletes/me/meals/{mealId}/analysis', method: 'POST', build: () => ({ path: `/v1/athletes/me/meals/${GHOST}/analysis`, headers: idem() }), expect: only(['athlete'], 403) },
  {
    n: 87, contract: 'POST /v1/athletes/me/meals/{mealId}/analysis/confirm', method: 'POST',
    build: () => ({ path: `/v1/athletes/me/meals/${GHOST}/analysis/confirm`, body: { kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 } }), expect: only(['athlete'], 403),
  },
  { n: 88, contract: 'POST /v1/athletes/me/photos', method: 'POST', build: () => ({ path: '/v1/athletes/me/photos', body: { purpose: 'meal' } }), expect: only(['athlete'], 400) }, // sem arquivo
  { n: 89, contract: 'GET /v1/photos/{photoId}/link', method: 'GET', build: () => ({ path: `/v1/photos/${GHOST}/link` }), expect: only([...COACHES, 'athlete'], 404) },
  { n: 91, contract: 'DELETE /v1/photos/{photoId}', method: 'DELETE', build: () => ({ path: `/v1/photos/${GHOST}` }), expect: only(['athlete'], 404) },
  // HIST-ET-025: medidas. O aluno do seed tem (f) e lê as próprias; o treinador vinculado do seed não tem (a) `health`: 403 CONSENT_REQUIRED; sem vínculo, 403.
  { n: 92, contract: 'GET /v1/athletes/{athleteId}/measurements', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/measurements` }), expect: only(['athlete'], 200) },
  // HIST-ET-026: álbum. O aluno da matriz não tem (c) `album` e o treinador vinculado não tem (c) nem (d): 403 CONSENT_REQUIRED. Treinador sem vínculo: 404.
  // O caminho com as autorizações está em test/body/album. A rota 96 responde sempre 403 FEATURE_DISABLED ao aluno (e 403 FORBIDDEN aos outros papéis).
  {
    n: 93, contract: 'GET /v1/athletes/{athleteId}/album', method: 'GET', build: (w) => ({ path: `/v1/athletes/${w.athleteId}/album` }),
    expect: only(['athlete', 'coach'], 403, 403, { adminCoach: 404, otherCoach: 404 }),
  },
  { n: 94, contract: 'GET /v1/athletes/me/album/compare', method: 'GET', build: () => ({ path: `/v1/athletes/me/album/compare?a=${GHOST}&b=${randomUUID()}` }), expect: only(['athlete'], 403) },
  { n: 95, contract: 'DELETE /v1/athletes/me/album', method: 'DELETE', build: () => ({ path: `/v1/athletes/me/album?ids=${GHOST}` }), expect: only(['athlete'], 404) },
  { n: 96, contract: 'POST /v1/athletes/me/body-fat', method: 'POST', build: () => ({ path: '/v1/athletes/me/body-fat', body: {} }), expect: only(['athlete'], 403) },
  // HIST-ET-027: direitos do titular. A rota 8 vale para todo papel (só o nome: sem senha). As outras são só do aluno, sobre os próprios dados.
  // Rota 99 com a senha certa e exportação inexistente: 404. Rota 101 com senha errada (422): com a certa, a conta do aluno da matriz seria apagada.
  // As rotas 100 (link assinado) e 103 (aviso) são públicas e ficam fora da matriz.
  { n: 8, contract: 'PATCH /v1/me', method: 'PATCH', build: () => ({ path: '/v1/me', body: { name: 'Pessoa Exemplo' } }), expect: everyone(200) },
  { n: 97, contract: 'POST /v1/me/exports', method: 'POST', build: () => ({ path: '/v1/me/exports', headers: idem() }), expect: only(['athlete'], 202) },
  { n: 98, contract: 'GET /v1/me/exports', method: 'GET', build: () => ({ path: '/v1/me/exports' }), expect: only(['athlete'], 200) },
  { n: 99, contract: 'POST /v1/me/exports/{exportId}/link', method: 'POST', build: () => ({ path: `/v1/me/exports/${GHOST}/link`, body: { password: TEST_PASSWORD } }), expect: only(['athlete'], 404) },
  { n: 101, contract: 'POST /v1/me/deletion', method: 'POST', build: () => ({ path: '/v1/me/deletion', body: { password: 'senha-errada-da-matriz' }, headers: idem() }), expect: only(['athlete'], 422) },
  { n: 102, contract: 'GET /v1/me/access-history', method: 'GET', build: () => ({ path: '/v1/me/access-history' }), expect: only(['athlete'], 200) },
];

/**
 * Rotas autenticadas do contrato que ainda respondem 501. Vazia desde a HIST-ET-007 (rota 25 implementada).
 * Uma rota nova que nasça com 501 entra aqui; o spec reprova se ela passar a responder outra coisa sem sair da lista.
 */
export const pendingUntil007: Array<{ n: number; contract: string; method: string; path: string; as: Persona }> = [];

/** Rotas do sprint 2 que ainda respondem 501. Vazia desde a HIST-ET-011 (rotas 29 a 36 implementadas). */
export const pendingS2: string[] = [];

/**
 * Rotas da semana de treino (51 a 54, 56, 57 e 62; HIST-ET-014 e 015) que existem só no contrato: os controladores nascem na etapa 2. As rotas 47 a 50, 55 e 58 saíram daqui com a HIST-ET-013.
 * Cada história tira as suas daqui e põe na matriz; src/contract.routes.spec.ts deixa estas rotas de fora da conferência de controlador
 * e reprova se uma delas ganhar controlador sem sair da lista. No fim do sprint a lista some.
 */
export const pendingS3: string[] = [
];

/**
 * Rotas do sprint 4 (59, 60 e 63 a 68; HIST-ET-017 e 018) que existem só no contrato: os controladores nascem na etapa 2.
 * Cada história tira as suas daqui e põe na matriz; src/contract.routes.spec.ts deixa estas rotas de fora da conferência de controlador
 * e reprova se uma delas ganhar controlador sem sair da lista. No fim do sprint a lista some.
 */
export const pendingS4: string[] = [
];

/**
 * Rotas autenticadas do sprint 5 que só têm o contrato: os controladores respondem 501 até a etapa 2. Hoje a lista está vazia:
 * a HIST-ET-022 tirou 81 a 83, a HIST-ET-023 tirou 84, 85, 88, 89 e 91 e a HIST-ET-024 tirou 86 e 87.
 * `as` é uma persona que passa pelo papel da rota; o spec exige o 501 com ela e reprova se a rota responder outra coisa sem sair desta lista.
 * Cada história tira as suas daqui e põe na matriz (routeCases). A rota 90 não entra: é pública (link assinado) e fica fora da matriz.
 */
export const pendingS5: Array<{ n: number; contract: string; method: string; path: string; as: Persona; body?: unknown; headers?: Record<string, string> }> = [
];

/**
 * Rotas autenticadas do sprint 6 (HIST-ET-025 a 028) que só têm o contrato: os controladores respondem 501 até a etapa 2.
 * `as` é uma persona que passa pelo papel da rota; o spec exige o 501 com ela, exige 401 sem token e reprova se a rota responder outra coisa
 * sem sair desta lista. Cada história tira as suas daqui e põe na matriz (routeCases). As rotas 100 (link assinado) e 103 (aviso) não entram: são públicas.
 * As chaves de idempotência são geradas a cada leitura de `headers`, para que duas chamadas não reaproveitem a resposta guardada.
 */
export const pendingS6: Array<{ n: number; contract: string; method: string; path: string; as: Persona; body?: unknown; readonly headers?: Record<string, string> }> = [
];
