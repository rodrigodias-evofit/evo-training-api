// HIST-ET-025, critério 12: ler `body_measurements` sem a concessão do AccessGate não compila (o tsc confere os @ts-expect-error).
import type { AccessGrant } from '../../src/modules/access/index.js';
import type { MeasurementRepository } from '../../src/modules/body/infra/measurement.repository.js';

declare const repo: MeasurementRepository;
declare const grant: AccessGrant;
const filter = { after: null, limit: 10 };

void repo.list(grant, filter);
void repo.positionOf(grant, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
// @ts-expect-error sem concessão: id solto não serve
void repo.list('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', filter);
// @ts-expect-error objeto parecido com concessão, sem a marca do AccessGate
void repo.positionOf({ kind: 'self', athleteId: 'x', tenantId: 'y', actorUserId: 'z', consents: [] }, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
