import { createParamDecorator, SetMetadata } from '@nestjs/common';
import { currentContext, type Actor } from '../tenancy/context.js';

export type Role = 'admin' | 'coach' | 'athlete';
export const PUBLIC_KEY = 'evo:public';
export const ROLES_KEY = 'evo:roles';
export const Public = () => SetMetadata(PUBLIC_KEY, true);
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles); // basta ter um dos papéis
export const CurrentActor = createParamDecorator((): Actor => {
  const actor = currentContext()?.actor;
  if (!actor) throw new Error('CurrentActor em rota sem autenticação');
  return actor;
});
