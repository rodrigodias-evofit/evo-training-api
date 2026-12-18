// Uma entrada para cada rota marcada com @HealthRoute: como chamá-la (como treinador vinculado) para provar que a revogação a bloqueia.
// Cada história com rota de saúde acrescenta a sua entrada no fim.
import type { ConsentWorld, RequestSpec } from './world.js';

export const healthRoutes: Record<string /* 'GET /v1/...' */, (w: ConsentWorld) => RequestSpec> = {
  'GET /_sonda/saude/:athleteId': (w) => ({ method: 'GET', path: `/_sonda/saude/${w.athleteId}` }),
  'GET /_sonda/falha/:athleteId': (w) => ({ method: 'GET', path: `/_sonda/falha/${w.athleteId}` }),
  // HIST-ET-011: lesões. O treinador vinculado só chega com a autorização `health` vigente.
  'GET /v1/athletes/:athleteId/injuries': (w) => ({ method: 'GET', path: `/v1/athletes/${w.athleteId}/injuries` }),
  'POST /v1/athletes/:athleteId/injuries': (w) => ({ method: 'POST', path: `/v1/athletes/${w.athleteId}/injuries`, body: { region: 'knee', startedOn: '2026-01-01' } }),
  'PATCH /v1/athletes/:athleteId/injuries/:injuryId': (w) => ({ method: 'PATCH', path: `/v1/athletes/${w.athleteId}/injuries/${w.athleteId}`, body: { status: 'closed' } }),
  // HIST-ET-018: alertas de dor. O alerta é o da fixture da equipe A (sem autorização concedida no seed). A rota 67 é uma lista: ver `omittingHealthRoutes`.
  'POST /v1/pain-alerts/:alertId/seen': (w) => ({ method: 'POST', path: `/v1/pain-alerts/${w.A.ids.painAlertId}/seen` }),
};

/**
 * Rotas de saúde que ainda respondem 501 (o corpo vem com a história dona). O teste exige o 501 e reprova quando a rota deixa de ser 501 sem
 * entrar em `healthRoutes`. Lista curta: as histórias 018, 023, 025 e 026 a esvaziam.
 */
export const pendingHealthRoutes: Record<string, (w: ConsentWorld) => RequestSpec> = {
  // Contrato do sprint 5. HIST-ET-023: refeições (84, 85) e fotos (88, 89, 90). A 023 move estas linhas para `healthRoutes` e acrescenta a operação `meal`.
  'GET /v1/athletes/:athleteId/meals': (w) => ({ method: 'GET', path: `/v1/athletes/${w.athleteId}/meals` }),
  'GET /v1/athletes/:athleteId/meals/summary': (w) => ({ method: 'GET', path: `/v1/athletes/${w.athleteId}/meals/summary?date=2027-01-04` }),
  'POST /v1/athletes/me/photos': () => ({ method: 'POST', path: '/v1/athletes/me/photos', as: 'athlete' }),
  'GET /v1/photos/:photoId/link': (w) => ({ method: 'GET', path: `/v1/photos/${w.athleteId}/link` }),
  'GET /v1/photos/:photoId/content': (w) => ({ method: 'GET', path: `/v1/photos/${w.athleteId}/content?exp=1&u=${w.A.tenantId}.${w.athleteId}&sig=${'0'.repeat(64)}` }),
  // HIST-ET-024: análise de refeição (86, 87). Só o aluno chama.
  'POST /v1/athletes/me/meals/:mealId/analysis': (w) => ({
    method: 'POST', path: `/v1/athletes/me/meals/${w.athleteId}/analysis`, as: 'athlete', headers: { 'idempotency-key': '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f6086' },
  }),
  'POST /v1/athletes/me/meals/:mealId/analysis/confirm': (w) => ({
    method: 'POST', path: `/v1/athletes/me/meals/${w.athleteId}/analysis/confirm`, as: 'athlete', body: { kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 },
  }),
};

/**
 * Rotas de saúde que são LISTAS (HIST-ET-018, rota 67): sem a autorização em vigor elas não dão 403, elas tiram o aluno da lista e respondem 200 sem erro e sem pista.
 * `visible(corpo)` diz se o item do aluno principal aparece. O teste de varredura exige visível com tudo concedido e invisível depois de cada revogação.
 */
export const omittingHealthRoutes: Record<string, { spec: (w: ConsentWorld) => RequestSpec; visible: (body: unknown, w: ConsentWorld) => boolean }> = {
  'GET /v1/pain-alerts': {
    spec: () => ({ method: 'GET', path: '/v1/pain-alerts?unseen=true' }),
    visible: (body, w) => ((body as { items?: Array<{ id: string }> }).items ?? []).some((i) => i.id === w.A.ids.painAlertListId),
  },
};
