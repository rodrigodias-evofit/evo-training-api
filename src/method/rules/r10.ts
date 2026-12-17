import type { AthleteContext, Violation, WeekTree } from '../types.js';

// R10: exercício fora do catálogo visível. Semana já publicada pode ser revalidada com allowArchived.
export function r10(tree: WeekTree, _ctx: AthleteContext, opts?: { allowArchived?: boolean }): Violation[] {
  if (opts?.allowArchived === true) return [];
  const out: Violation[] = [];
  for (const day of tree.days) {
    for (const item of day.items) {
      if (item.exercise.visible === true) continue;
      out.push({ rule: 'R10', code: 'EXERCISE_NOT_ALLOWED', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: { exerciseCode: item.exercise.code } });
    }
  }
  return out;
}
