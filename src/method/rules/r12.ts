import type { Violation, WeekTree } from '../types.js';

// R12: mudança ainda não decidida.
export function r12(tree: WeekTree): Violation[] {
  const out: Violation[] = [];
  for (const day of tree.days) {
    for (const item of day.items) {
      if (item.changeState !== 'pending') continue;
      out.push({ rule: 'R12', code: 'CHANGE_PENDING', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: {} });
    }
  }
  return out;
}
