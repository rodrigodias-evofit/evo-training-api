import type { Db } from '../platform/db/index.js';
import { throttlePurge } from './throttle-purge.js';

/** Cada história que cria comando de operador acrescenta uma linha aqui. */
export const commands: Record<string, (db: Db, log: (msg: string) => void) => Promise<void>> = {
  'throttle:purge': async (db, log) => log(`Apagou ${await throttlePurge(db)} linhas.`),
};
