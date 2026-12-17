import type { AthleteContext, Violation, WeekTree } from '../types.js';

// R01: pico não pode seguir pico (nível da semana).
export function r01(_tree: WeekTree, ctx: AthleteContext): Violation[] {
  if (ctx.previousPhase === 'pico' && ctx.intent === 'pico') {
    return [{ rule: 'R01', code: 'PEAK_AFTER_PEAK', severity: 'error', dayIndex: null, itemId: null, detail: { previousPhase: 'pico', intent: 'pico' } }];
  }
  return [];
}
