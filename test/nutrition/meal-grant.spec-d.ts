// HIST-ET-023, critério 15: ler `meals` sem a concessão do AccessGate não compila (o tsc confere os @ts-expect-error).
import type { AccessGrant } from '../../src/modules/access/index.js';
import type { MealRepository } from '../../src/modules/nutrition/infra/meal.repository.js';

declare const repo: MealRepository;
declare const grant: AccessGrant;
const filter = { after: null, limit: 10 };

void repo.list(grant, filter);
void repo.day(grant, '2027-01-04');
// @ts-expect-error sem concessão: id solto não serve
void repo.list('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', filter);
// @ts-expect-error objeto parecido com concessão, sem a marca do AccessGate
void repo.day({ kind: 'self', athleteId: 'x', tenantId: 'y', actorUserId: 'z', consents: [] }, '2027-01-04');
