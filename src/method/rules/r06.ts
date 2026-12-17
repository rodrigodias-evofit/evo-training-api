import { RANGES } from '../ranges.v1.js';
import type { Violation, WeekTree } from '../types.js';

// R06: fora do aquecimento, o mesmo exercício em dias distintos: mais de 2 dias, ou 3 dias seguidos (7 e 1 não são seguidos).
export function r06(tree: WeekTree): Violation[] {
  const daysByCode = new Map<string, Set<number>>();
  for (const day of tree.days) {
    for (const item of day.items) {
      if (item.blockKind === 'warmup') continue;
      const set = daysByCode.get(item.exercise.code) ?? new Set<number>();
      set.add(day.dayIndex);
      daysByCode.set(item.exercise.code, set);
    }
  }
  const out: Violation[] = [];
  for (const [code, set] of daysByCode) {
    const days = [...set].sort((a, b) => a - b);
    const window = RANGES.maxConsecutiveDays + 1;
    let seq = false;
    for (let i = 0; i + window - 1 < days.length; i++) {
      if (days[i + window - 1] - days[i] === window - 1) seq = true;
    }
    const reason = seq ? 'three_consecutive' : days.length > RANGES.maxDaysPerWeek ? 'over_two' : null;
    if (reason) out.push({ rule: 'R06', code: 'MOVEMENT_REPEAT', severity: 'error', dayIndex: null, itemId: null, detail: { reason, exerciseCode: code, days: days.length } });
  }
  return out;
}
