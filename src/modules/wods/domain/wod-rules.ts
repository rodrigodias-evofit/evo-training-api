import { RANGES, formatBadge, trioCheck } from '../../../method/index.js';
import type { Violation, WodInput } from './wod.types.js';

/**
 * Regras do WOD (código puro). R07: a página aceita no máximo 13 movimentos (14 ou mais bloqueia, como na semana).
 * R10: exercício precisa estar visível à equipe (arquivado ou de outra equipe não vale). R11: no trio, repetição divisível por 3.
 * FORMAT: parâmetros do formato e coerência entre modalidade e divisão da dupla.
 */
export function validateWod(input: WodInput, visibleExerciseIds: ReadonlySet<string>): Violation[] {
  const v: Violation[] = [];
  const moves = input.blocks.flatMap((b, bi) => b.movements.map((m, mi) => ({ m, path: `blocks.${bi}.movements.${mi}` })));
  if (moves.length >= RANGES.pageBlockLines) v.push({ rule: 'R07', path: 'blocks' });
  for (const { m, path } of moves) {
    if (!visibleExerciseIds.has(m.exerciseId)) v.push({ rule: 'R10', path: `${path}.exerciseId` });
    if (m.scaledExerciseId !== null && !visibleExerciseIds.has(m.scaledExerciseId)) v.push({ rule: 'R10', path: `${path}.scaledExerciseId` });
    if (input.modality === 'trio' && m.reps !== null && !trioCheck(m.reps).ok) v.push({ rule: 'R11', path: `${path}.reps` });
  }
  if ((input.modality === 'pair') !== (input.pairSplit !== null)) v.push({ rule: 'FORMAT', path: 'pairSplit' });
  const field = formatParamViolation(input);
  if (field !== null) v.push({ rule: 'FORMAT', path: `formatParams.${field}` });
  return v;
}

/** Campo do parâmetro que falta ou está fora da faixa do formato (a faixa vem do motor do método); nulo se tudo certo. */
function formatParamViolation(input: WodInput): string | null {
  const given: Record<string, number> = {};
  for (const [k, val] of Object.entries(input.formatParams)) if (val !== null) given[k] = val;
  try {
    formatBadge(input.format, given);
    return null;
  } catch (e) {
    const m = /^FORMAT_PARAM_(?:MISSING|INVALID):(\w+)$/.exec(e instanceof Error ? e.message : '');
    return m ? m[1]! : 'minutes';
  }
}
