import type { Type } from '@nestjs/common';
import { IdentityModule } from './modules/identity/index.js';

/** Cada história que cria módulo de negócio acrescenta o módulo aqui. */
export const featureModules: Type<unknown>[] = [IdentityModule];
