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
export const pendingHealthRoutes: Record<string, (w: ConsentWorld) => RequestSpec> = {};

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
