import type { AthleteContext, Violation, WeekTree } from '../types.js';

// R05: equipamento que o aluno não tem.
export function r05(tree: WeekTree, ctx: AthleteContext): Violation[] {
  const out: Violation[] = [];
  for (const day of tree.days) {
    for (const item of day.items) {
      const missing = item.exercise.equipment.find(q => !ctx.equipment.includes(q));
      if (missing === undefined) continue;
      out.push({ rule: 'R05', code: 'EQUIPMENT_MISSING', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: { missing, substituteCode: item.exercise.substitutes[missing] ?? null } });
    }
  }
  return out;
}
