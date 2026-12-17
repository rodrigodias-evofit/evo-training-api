import { PCT_TO_RPE } from './ranges.v1.js';
import type { AthleteContext, WeekTree } from './types.js';

// Cópia nova; a entrada nunca é alterada. Percentual sem marca de 1RM vira RPE com reteste recomendado.
export function normalizeLoads(tree: WeekTree, ctx: Pick<AthleteContext, 'marks'>): WeekTree {
  const copy = structuredClone(tree);
  for (const day of copy.days) {
    for (const item of day.items) {
      if (item.load.kind !== 'pct_1rm') continue;
      const mark = ctx.marks[item.exercise.code];
      if (mark > 0) continue;
      // Percentual sem valor continua sem valor: o motor nunca inventa uma carga. A R04 trata RPE ausente como máximo.
      const { value } = item.load;
      item.load = { kind: 'rpe', value: value === null ? null : PCT_TO_RPE(value), retestRecommended: true };
    }
  }
  return copy;
}
