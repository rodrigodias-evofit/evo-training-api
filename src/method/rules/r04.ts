import { RANGES } from '../ranges.v1.js';
import { hasActiveInjury } from '../phases.js';
import type { AthleteContext, Violation, WeekTree } from '../types.js';

// R04: readaptação sem percentual, sem máximo e sem impacto (L-33); lesão ativa exige readaptação (L-58).
export function r04(tree: WeekTree, ctx: AthleteContext): Violation[] {
  const injured = hasActiveInjury(ctx.injuries);
  const out: Violation[] = [];
  if (injured && ctx.intent !== 'readaptacao') {
    out.push({ rule: 'R04', code: 'REHAB_NO_PERCENT_OR_MAX', severity: 'error', dayIndex: null, itemId: null, detail: { reason: 'intent', intent: ctx.intent } });
  }
  if (ctx.intent !== 'readaptacao' && !injured) return out;
  for (const day of tree.days) {
    for (const item of day.items) {
      const { load, exercise: ex } = item;
      let reason: string | null = null;
      if (load.kind === 'pct_1rm' || load.kind === 'kg') reason = 'load';
      else if (load.kind === 'rpe' && !(load.value !== null && load.value < RANGES.rehabMaxRpeExclusive)) reason = 'max';   // RPE ausente conta como máximo
      else if (!ex.isTechnique && ex.equipment.length > 0) reason = 'kind';
      else if (ex.highImpact) reason = 'high_impact';
      if (reason) {
        out.push({ rule: 'R04', code: 'REHAB_NO_PERCENT_OR_MAX', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: { reason, exerciseCode: ex.code } });
      }
    }
  }
  return out;
}
