import type { Violation, WeekTree } from '../types.js';

// R11: repetições do trio divisíveis por 3. Repetição não inteira também reprova. reps nulo não dispara.
export function r11(tree: WeekTree): Violation[] {
  const out: Violation[] = [];
  for (const day of tree.days) {
    for (const item of day.items) {
      if (item.groupMode !== 'trio' || item.reps === null) continue;
      if (Number.isInteger(item.reps) && item.reps % 3 === 0) continue;
      out.push({ rule: 'R11', code: 'TRIO_NOT_DIVISIBLE', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: { reps: item.reps } });
    }
  }
  return out;
}
