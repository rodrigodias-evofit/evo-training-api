import { strengthVolume } from './w03.js';
import type { AthleteContext, Violation, WeekTree } from '../types.js';

// W04: no pico, volume de força maior que o da semana anterior (L-6: só avisa).
export function w04(tree: WeekTree, ctx: AthleteContext): Violation[] {
  if (ctx.intent !== 'pico' || !ctx.previousTree) return [];
  const before = strengthVolume(ctx.previousTree);
  const now = strengthVolume(tree);
  if (now <= before) return [];
  return [{ rule: 'W04', code: 'PEAK_VOLUME_UP', severity: 'warning', dayIndex: null, itemId: null, detail: { previous: before, current: now } }];
}
