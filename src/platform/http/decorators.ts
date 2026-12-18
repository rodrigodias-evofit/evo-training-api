import { createParamDecorator, SetMetadata } from '@nestjs/common';
import { currentContext, type Actor } from '../tenancy/context.js';

export type Role = 'admin' | 'coach' | 'athlete';
export const PUBLIC_KEY = 'evo:public';
export const ROLES_KEY = 'evo:roles';
export const Public = () => SetMetadata(PUBLIC_KEY, true);
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles); // basta ter um dos papéis
/** Qualquer usuário logado. Toda rota declara quem entra: `@Roles(...ALL_ROLES)` ou `@Public()` (src/deny-by-default.spec.ts). */
export const ALL_ROLES: Role[] = ['admin', 'coach', 'athlete'];
export const CurrentActor = createParamDecorator((): Actor => {
  const actor = currentContext()?.actor;
  if (!actor) throw new Error('CurrentActor em rota sem autenticação');
  return actor;
});
