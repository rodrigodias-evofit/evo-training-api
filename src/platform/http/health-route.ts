import { SetMetadata } from '@nestjs/common';

/** Marcas de rota (HIST-ET-010). Toda rota HTTP leva exatamente uma: `@HealthRoute(...kinds)` ou `@NoHealth()`. Fica em platform para todo módulo poder usar. */
export const HEALTH_ROUTE_KEY = 'evo:health-kinds';
export const NO_HEALTH_KEY = 'evo:no-health';
/** Lê ou grava dado de saúde; `kinds` são as autorizações que a rota exige. O módulo `access` a exporta com os tipos fechados. */
export const HealthRouteMark = (...kinds: string[]) => SetMetadata(HEALTH_ROUTE_KEY, kinds);
/** Declara que a rota não toca dado de saúde. */
export const NoHealth = () => SetMetadata(NO_HEALTH_KEY, true);
