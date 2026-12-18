import type { Format } from '../../../method/index.js';
import type { ResultKind } from './wod.types.js';

/**
 * Tipos de resultado que cada formato aceita (HIST-ET-022; o PRD não diz, e o dono pode ajustar sem migração: o banco aceita os três).
 * As chaves são os códigos do motor (L-36): `n_rounds` é "rounds for time", `death_by` é o EMOM ascendente e `engine` é a recuperação.
 * Lista vazia: o formato não registra resultado.
 */
export const allowedResultKinds: Readonly<Record<Format, readonly ResultKind[]>> = {
  amrap: ['rounds_reps'],
  for_time: ['time'],
  ladder_21_15_9: ['time'],
  chipper: ['time'],
  n_rounds: ['time'],
  emom: ['load', 'rounds_reps'],
  death_by: ['load', 'rounds_reps'],
  intervals: ['rounds_reps'],
  tabata: ['rounds_reps'],
  engine: [],
};

export const acceptsResult = (format: Format, kind: ResultKind): boolean => allowedResultKinds[format]?.includes(kind) ?? false;
