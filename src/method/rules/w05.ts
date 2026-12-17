import type { AthleteContext, Violation, WeekTree } from '../types.js';

// W05: há item de força e nenhuma marca de 1RM para os exercícios de força da árvore.
export function w05(tree: WeekTree, ctx: AthleteContext): Violation[] {
  const codes = tree.days.flatMap(d => d.items.filter(i => i.blockKind === 'strength').map(i => i.exercise.code));
  if (codes.length === 0) return [];
  if (codes.some(c => ctx.marks[c] > 0)) return [];
  return [{ rule: 'W05', code: 'NO_ONE_RM_MARK', severity: 'warning', dayIndex: null, itemId: null, detail: {} }];
}
