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
};

/**
 * Rotas de saúde que ainda respondem 501 (o corpo vem com a história dona). O teste exige o 501 e reprova quando a rota deixa de ser 501 sem
 * entrar em `healthRoutes`. Lista curta: as histórias 018, 023, 025 e 026 a esvaziam.
 */
export const pendingHealthRoutes: Record<string, (w: ConsentWorld) => RequestSpec> = {};
