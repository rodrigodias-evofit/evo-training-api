import { RANGES, round2 } from '../ranges.v1.js';
import type { AthleteContext, Violation, WeekTree } from '../types.js';

export const strengthVolume = (t: WeekTree): number =>
  t.days.reduce((acc, d) => acc + d.items.filter(i => i.blockKind === 'strength').reduce((a, i) => a + (i.sets ?? 0) * (i.reps ?? 0), 0), 0);

// W03: no deload, volume de força fora de -50% a -40% da semana anterior.
export function w03(tree: WeekTree, ctx: AthleteContext): Violation[] {
  if (ctx.intent !== 'deload' || !ctx.previousTree) return [];
  const before = strengthVolume(ctx.previousTree);
  if (before === 0) return [];
  const now = strengthVolume(tree);
  const change = round2(((now - before) / before) * 100);
  if (change >= RANGES.deloadVolumeChangePct.min && change <= RANGES.deloadVolumeChangePct.max) return [];
  return [{ rule: 'W03', code: 'DELOAD_VOLUME_OFF', severity: 'warning', dayIndex: null, itemId: null, detail: { previous: before, current: now, changePct: change } }];
}
