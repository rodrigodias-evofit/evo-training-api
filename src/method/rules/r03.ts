import type { AthleteContext, Violation, WeekTree } from '../types.js';

// R03: exercício que carrega a região da lesão ativa (L-30). Na dúvida, bloqueia.
// Uma violação por item: a primeira causa que casar (região, padrão, sem região).
export function r03(tree: WeekTree, ctx: AthleteContext): Violation[] {
  const active = ctx.injuries.filter(i => i.active);
  if (active.length === 0) return [];
  const out: Violation[] = [];
  for (const day of tree.days) {
    for (const item of day.items) {
      const ex = item.exercise;
      let reason: string | null = null;
      let injuryRegion: string | null = null;
      const byRegion = active.find(i => ex.stressRegions.includes(i.region));
      if (byRegion) { reason = 'region'; injuryRegion = byRegion.region; }
      else {
        const byPattern = active.find(i => i.pattern !== null && i.pattern === ex.pattern);
        if (byPattern) { reason = 'pattern'; injuryRegion = byPattern.region; }
        else if (ex.stressRegions.length === 0) { reason = 'no_region'; injuryRegion = active[0].region; }
      }
      if (reason) {
        out.push({ rule: 'R03', code: 'INJURY_CONFLICT', severity: 'error', dayIndex: day.dayIndex, itemId: item.id, detail: { reason, injuryRegion, exerciseCode: ex.code } });
      }
    }
  }
  return out;
}
