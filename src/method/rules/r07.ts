import { RANGES } from '../ranges.v1.js';
import type { Violation, WeekTree } from '../types.js';

// R07: página (dia, parte) com 14 itens ou mais fora do aquecimento. 13 é só o aviso W02.
export function r07(tree: WeekTree): Violation[] {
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
  return [...count.values()].filter(c => c.n >= RANGES.pageBlockLines).map(c => ({
    rule: 'R07', code: 'PAGE_OVER_LIMIT', severity: 'error' as const, dayIndex: c.dayIndex, itemId: null, detail: { part: c.part, lines: c.n },
  }));
}
