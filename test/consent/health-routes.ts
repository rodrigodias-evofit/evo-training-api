// Uma entrada para cada rota marcada com @HealthRoute: como chamá-la (como treinador vinculado) para provar que a revogação a bloqueia.
// Cada história com rota de saúde acrescenta a sua entrada no fim.
import { randomUUID } from 'node:crypto';
import { signLink } from '../../src/platform/http/signed-link.js';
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
  // HIST-ET-023: refeições (84, 85), envio de foto (88, sem arquivo: 400 com a autorização, 403 sem ela) e foto de refeição (89, 90).
  // A foto é a de refeição do seed. Nas rotas 89 e 90 a política da finalidade decide: para foto de refeição valem (a) e (f), não `album` (`kinds`).
  'GET /v1/athletes/:athleteId/meals': (w) => ({ method: 'GET', path: `/v1/athletes/${w.athleteId}/meals` }),
  'GET /v1/athletes/:athleteId/meals/summary': (w) => ({ method: 'GET', path: `/v1/athletes/${w.athleteId}/meals/summary?date=2027-01-04` }),
  // A rota 88 leva health_diary e album desde o contrato do sprint 6 (HIST-ET-026); para foto de refeição só vale (f) `health_diary` (`kinds`).
  'POST /v1/athletes/me/photos': () => ({ method: 'POST', path: '/v1/athletes/me/photos', as: 'athlete', body: { purpose: 'meal' }, kinds: ['health_diary'] }),
  'GET /v1/photos/:photoId/link': (w) => ({ method: 'GET', path: `/v1/photos/${w.A.ids.photoId}/link`, kinds: ['health', 'health_diary'] }),
  'GET /v1/photos/:photoId/content': (w) => {
    const exp = Math.floor(Date.now() / 1000) + 300;
    const sig = signLink(process.env.PHOTO_LINK_SECRET!, 'photo', ['photo', w.A.ids.photoId!, w.A.tenantId, w.A.coachId], exp);
    // O objeto da foto do seed não existe: com tudo concedido a rota responde 404 (depois da checagem de acesso); sem autorização, 403.
    return { method: 'GET', path: `/v1/photos/${w.A.ids.photoId}/content?exp=${exp}&u=${w.A.tenantId}.${w.A.coachId}&sig=${sig}`, kinds: ['health', 'health_diary'] };
  },
  // HIST-ET-024: análise da refeição do seed (86, 87). Só o aluno chama. O teste liga a chave `real_photo_ai` (consent-revoke.spec.ts): desligada, a rota 86
  // responderia 403 FEATURE_DISABLED mesmo com tudo concedido. Com tudo concedido: 202 ou 409 (86) e 409 (87); revogada (b) ou (f): 403 CONSENT_REQUIRED.
  // A rota 86 exige Idempotency-Key, e a mesma chave devolveria a resposta guardada: cada leitura de `headers` gera uma chave nova.
  'POST /v1/athletes/me/meals/:mealId/analysis': (w) => ({
    method: 'POST', path: `/v1/athletes/me/meals/${w.A.ids.mealId}/analysis`, as: 'athlete',
    get headers() { return { 'idempotency-key': randomUUID() }; },
  }),
  'POST /v1/athletes/me/meals/:mealId/analysis/confirm': (w) => ({
    method: 'POST', path: `/v1/athletes/me/meals/${w.A.ids.mealId}/analysis/confirm`, as: 'athlete', body: { kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 },
  }),
  // HIST-ET-025: medidas (92), lidas pelo treinador vinculado com (a) e (f). A operação `measurement` da sincronização (rota 64, @NoHealth) é conferida
  // à parte em consent-revoke.spec.ts, porque quem decide é o tratador.
  'GET /v1/athletes/:athleteId/measurements': (w) => ({ method: 'GET', path: `/v1/athletes/${w.athleteId}/measurements` }),
  // HIST-ET-026: álbum (93) pelo treinador vinculado, com (c) `album` e (d) `album_coach`; comparação (94) só pelo aluno, com (c). Com tudo concedido,
  // a 94 com ids que não existem responde 404 (a autorização é conferida antes). As rotas 88, 89 e 90 com foto de álbum e a 95 (apagar, @NoHealth)
  // estão em consent-revoke.spec.ts, na seção da HIST-ET-026: a chave deste mapa é a rota, e as três já servem a foto de refeição aqui.
  'GET /v1/athletes/:athleteId/album': (w) => ({ method: 'GET', path: `/v1/athletes/${w.athleteId}/album` }),
  'GET /v1/athletes/me/album/compare': () => ({
    method: 'GET', path: `/v1/athletes/me/album/compare?a=${randomUUID()}&b=${randomUUID()}`, as: 'athlete',
  }),
};

/**
 * Rotas de saúde que ainda respondem 501 (o corpo vem com a história dona). O teste exige o 501 e reprova quando a rota deixa de ser 501 sem
 * entrar em `healthRoutes`. Vazia desde a HIST-ET-026: as histórias 018, 023, 024, 025 e 026 a esvaziaram.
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
