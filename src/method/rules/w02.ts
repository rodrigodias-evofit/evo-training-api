import { RANGES } from '../ranges.v1.js';
import type { Violation, WeekTree } from '../types.js';

// W02: página (dia, parte) com exatamente 13 itens fora do aquecimento.
export function w02(tree: WeekTree): Violation[] {
  const count = new Map<string, { dayIndex: number; part: number; n: number }>();
  for (const day of tree.days) {
    for (const item of day.items) {
      if (item.blockKind === 'warmup') continue;
      const k = `${day.dayIndex}/${item.part}`;
      const c = count.get(k) ?? { dayIndex: day.dayIndex, part: item.part, n: 0 };
      c.n += 1;
      count.set(k, c);
    }
  }
  return [...count.values()].filter(c => c.n === RANGES.pageFullLines).map(c => ({
    rule: 'W02', code: 'PAGE_FULL', severity: 'warning' as const, dayIndex: c.dayIndex, itemId: null, detail: { part: c.part, lines: c.n },
  }));
}
