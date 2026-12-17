import { hasActiveInjury } from '../phases.js';
import type { AthleteContext, Violation, WeekTree } from '../types.js';

// R02: depois do pico, só deload (ou readaptação com lesão ativa). Pico depois de pico é da R01.
export function r02(_tree: WeekTree, ctx: AthleteContext): Violation[] {
  if (ctx.previousPhase !== 'pico') return [];
  if (ctx.intent === 'deload' || ctx.intent === 'pico') return [];
  if (ctx.intent === 'readaptacao' && hasActiveInjury(ctx.injuries)) return [];
  return [{ rule: 'R02', code: 'ONLY_DELOAD_AFTER_PEAK', severity: 'error', dayIndex: null, itemId: null, detail: { previousPhase: 'pico', intent: ctx.intent } }];
}
