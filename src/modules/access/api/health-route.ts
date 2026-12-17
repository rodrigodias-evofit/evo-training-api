import { HEALTH_ROUTE_KEY, HealthRouteMark, NO_HEALTH_KEY, NoHealth } from '../../../platform/http/index.js';
import type { ConsentKind } from '../domain/consent-kind.js';

export { HEALTH_ROUTE_KEY, NO_HEALTH_KEY, NoHealth };
/** Rota que lê ou grava dado de saúde, com os tipos de autorização que ela exige (histórias 011, 018, 023, 025, 026). */
export const HealthRoute = (...kinds: ConsentKind[]) => HealthRouteMark(...kinds);
