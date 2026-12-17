import { hasActiveInjury } from './phases.js';
import type { AthleteContext, ExerciseRef } from './types.js';

export type FilterReason = 'not_visible' | 'injured_region' | 'injured_pattern' | 'no_region' | 'equipment' | 'rehab_kind' | 'high_impact' | 'manual_plan';
export interface FilterResult { allowed: ExerciseRef[]; removed: { code: string; reason: FilterReason }[]; manualPlanRequired: boolean }

export function filterExercises(catalog: ExerciseRef[], ctx: Pick<AthleteContext, 'intent' | 'injuries' | 'equipment'>): FilterResult {
  const active = ctx.injuries.filter(i => i.active);
  if (active.some(i => i.region === 'other')) {
    return { allowed: [], removed: catalog.map(e => ({ code: e.code, reason: 'manual_plan' as const })), manualPlanRequired: true };
  }
  const rehab = ctx.intent === 'readaptacao' || hasActiveInjury(ctx.injuries);
  const allowed: ExerciseRef[] = [];
  const removed: FilterResult['removed'] = [];
  for (const e of catalog) {
    let reason: FilterReason | null = null;
    if (e.visible !== true) reason = 'not_visible';
    else if (active.some(i => e.stressRegions.includes(i.region))) reason = 'injured_region';
    else if (active.some(i => i.pattern !== null && i.pattern === e.pattern)) reason = 'injured_pattern';
    else if (e.stressRegions.length === 0 && active.length > 0) reason = 'no_region';
    else if (e.equipment.some(q => !ctx.equipment.includes(q))) reason = 'equipment';
    else if (rehab && !e.isTechnique && e.equipment.length > 0) reason = 'rehab_kind';
    else if (rehab && e.highImpact) reason = 'high_impact';
    if (reason) removed.push({ code: e.code, reason });
    else allowed.push(e);
  }
  return { allowed, removed, manualPlanRequired: false };
}
