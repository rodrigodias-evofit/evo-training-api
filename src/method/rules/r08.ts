import type { AthleteContext, Violation, WeekTree } from '../types.js';

// R08: percentual sem marca de 1RM (ausente, zero, negativa ou inválida).
export function r08(tree: WeekTree, ctx: AthleteContext): Violation[] {
  const out: Violation[] = [];
  for (const day of tree.days) {
    for (const item of day.items) {
      if (item.load.kind !== 'pct_1rm') continue;
      if (ctx.marks[item.exercise.code] > 0) continue;
      out.push({ rule: 'R08', code: 'NO_ONE_RM_FOR_PERCENT', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: { exerciseCode: item.exercise.code } });
    }
  }
  return out;
}
