export { AccessModule } from './access.module.js';
export { AccessGate } from './app/access-gate.js';
export { AccessService } from './app/access.service.js';
export type { AccessGrant } from './domain/grant.js';
export type { Need, AccessReason } from './domain/need.js';
export { CONSENT_KINDS, type ConsentKind } from './domain/consent-kind.js';
export { consentKindSchema, consentStateNameSchema } from './api/dto/consent.dto.js';
