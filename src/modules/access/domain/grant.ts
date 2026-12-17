import type { ConsentKind } from './consent-kind.js';

// A marca só existe neste arquivo; index.ts NÃO exporta mintGrant. Só o AccessGate cria um AccessGrant.
declare const grantBrand: unique symbol;
export type GrantKind = 'self' | 'link' | 'team_admin' | 'system';
export interface AccessGrant {
  readonly [grantBrand]: true;
  readonly kind: GrantKind;
  readonly athleteId: string;
  readonly tenantId: string;
  readonly actorUserId: string;
  readonly consents: readonly ConsentKind[];
}
export function mintGrant(g: Omit<AccessGrant, typeof grantBrand>): AccessGrant {
  return g as AccessGrant;
}
