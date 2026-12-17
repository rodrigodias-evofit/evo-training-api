// Verificado pelo `tsc` (fora do vitest): cada @ts-expect-error reprova se a linha seguinte deixar de dar erro.
import type { AccessGate, AccessGrant } from '../../src/modules/access/index.js';
import * as accessIndex from '../../src/modules/access/index.js';
import { mintGrant } from '../../src/modules/access/domain/grant.js';

// (a) um objeto escrito à mão não é um AccessGrant: a marca só nasce em mintGrant, usado só pelo gate.
// @ts-expect-error falta a marca de concessão
export const forged: AccessGrant = { kind: 'self', athleteId: 'x', tenantId: 'y', actorUserId: 'z', consents: [] };
// @ts-expect-error um cast direto de objeto parcial também não passa sem a marca
export const forged2: AccessGrant = { kind: 'link' } as { kind: 'link' };

// (b) o índice do módulo não exporta mintGrant.
// @ts-expect-error mintGrant não é exportado por access/index.ts
export const leaked = accessIndex.mintGrant;
// @ts-expect-error nem o tipo da marca
export type Leak = accessIndex.GrantKind;

// (c) o retorno de forAthlete é um AccessGrant (e só o gate o produz).
type Ret = Awaited<ReturnType<AccessGate['forAthlete']>>;
export const ok: Ret extends AccessGrant ? true : never = true;
export const sameType: AccessGrant extends Ret ? true : never = true;

// mintGrant existe só para o próprio módulo; aqui apenas confirmamos que devolve a marca.
export const minted: ReturnType<typeof mintGrant> extends AccessGrant ? true : never = true;
