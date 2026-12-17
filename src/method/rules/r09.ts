import { isValidVideoQuery } from '../video-query.js';
import type { Violation, WeekTree } from '../types.js';

// R09: consulta de vídeo inválida. Item de cooldown sem consulta não dispara.
export function r09(tree: WeekTree): Violation[] {
  const out: Violation[] = [];
  for (const day of tree.days) {
    for (const item of day.items) {
      const q = item.videoQuery;
      if (q === null && item.blockKind === 'cooldown') continue;
      if (q !== null && typeof q === 'string' && isValidVideoQuery(q)) continue;
      out.push({ rule: 'R09', code: 'VIDEO_QUERY_INVALID', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: { reason: q === null ? 'missing' : 'format' } });
    }
  }
  return out;
}
