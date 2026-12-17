// Verificado pelo `tsc` (fora do vitest): lesão é dado de saúde, e toda leitura do repositório pede a concessão do AccessGate.
import type { AccessGrant } from '../../src/modules/access/index.js';
import type { InjuryRepository } from '../../src/modules/athletes/infra/injury.repository.js';

declare const repo: InjuryRepository;
declare const grant: AccessGrant;

// Sem concessão, nenhuma leitura compila.
// @ts-expect-error list() exige o AccessGrant
export const a = repo.list();
// @ts-expect-error findById() exige o AccessGrant como primeiro parâmetro
export const b = repo.findById('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
// @ts-expect-error activeRestrictions() exige o AccessGrant
export const c = repo.activeRestrictions();
// Um id de aluno solto não vale no lugar da concessão.
// @ts-expect-error o primeiro parâmetro é o AccessGrant, não um texto
export const d = repo.list('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
// @ts-expect-error a escrita também exige a concessão
export const e = repo.insert({ region: 'knee', patternCode: null, note: null, startedOn: '2027-01-05' });

// Com a concessão, compila.
export const ok1 = repo.list(grant);
export const ok2 = repo.findById(grant, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
export const ok3 = repo.activeRestrictions(grant);
