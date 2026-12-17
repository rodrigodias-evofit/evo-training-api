import { RANGES, round2 } from '../ranges.v1.js';
import type { AthleteContext, Load, Violation, WeekItem, WeekTree } from '../types.js';

const inRange = (n: number, r: { min: number; max: number }): boolean => n >= r.min && n <= r.max;
const flat = (t: WeekTree): { dayIndex: number; item: WeekItem }[] => t.days.flatMap(d => d.items.map(item => ({ dayIndex: d.dayIndex, item })));
const key = (i: WeekItem): string => `${i.exercise.code}|${i.blockKind}`;
const sameLoad = (a: Load, b: Load): boolean => a.kind === b.kind && a.value === b.value;

// W01: carga fora da faixa da intenção, só em itens do bloco strength.
// Casa com o item anterior pelo par (exercício, bloco), na ordem de aparição. Toda comparação usa round2.
export function w01(tree: WeekTree, ctx: AthleteContext): Violation[] {
  if (ctx.intent === 'readaptacao') return [];
  const queues = new Map<string, WeekItem[]>();
  if (ctx.previousTree) {
    for (const { item } of flat(ctx.previousTree)) queues.set(key(item), [...(queues.get(key(item)) ?? []), item]);
  }
  const out: Violation[] = [];
  const warn = (dayIndex: number, item: WeekItem, reason: string, detail: Record<string, string | number | null> = {}): void => {
    out.push({ rule: 'W01', code: 'LOAD_OUT_OF_RANGE', severity: 'warning', dayIndex, itemId: item.id, detail: { intent: ctx.intent, reason, ...detail } });
  };
  for (const { dayIndex, item } of flat(tree)) {
    const prev = queues.get(key(item))?.shift();   // consome mesmo fora do bloco strength para manter a ordem
    if (item.blockKind !== 'strength') continue;
    const cur = item.load;
    switch (ctx.intent) {
      case 'pico':
        if (cur.kind === 'pct_1rm' && cur.value !== null && !inRange(round2(cur.value), RANGES.peakPct)) warn(dayIndex, item, 'peak_pct', { value: cur.value });
        break;
      case 'deload':
        if (cur.kind === 'pct_1rm' && cur.value !== null && !inRange(round2(cur.value), RANGES.deloadPct)) warn(dayIndex, item, 'deload_pct', { value: cur.value });
        break;
      case 'segurar':
      case 'renovar':
        if (prev && !sameLoad(cur, prev.load)) warn(dayIndex, item, 'load_changed');
        break;
      case 'progredir': {
        if (!prev) break;
        const p = prev.load;
        if (cur.kind === 'none' && p.kind === 'none') break;
        if (cur.kind !== p.kind) { warn(dayIndex, item, 'kind_changed'); break; }
        if (cur.value === null || p.value === null) break;
        if (cur.kind === 'pct_1rm') {
          if (p.value <= 0) break;
          const rel = round2(((cur.value - p.value) / p.value) * 100);
          if (!inRange(rel, RANGES.progressPctRelative)) warn(dayIndex, item, 'pct_step', { variation: rel });
        } else if (cur.kind === 'rpe') {
          const step = round2(cur.value - p.value);
          if (!inRange(step, RANGES.progressRpeStep)) warn(dayIndex, item, 'rpe_step', { variation: step });
        }
        break;
      }
      case 'progredir_carga_volume': {
        if (!prev) break;
        const p = prev.load;
        if (cur.kind === 'none' && p.kind === 'none') break;
        if (cur.kind !== p.kind) { warn(dayIndex, item, 'kind_changed'); break; }
        if (cur.value === null || p.value === null) break;
        const extra = RANGES.loadVolumeExtra;
        const volumeUp = (item.sets !== null && prev.sets !== null && item.sets - prev.sets === extra)
          || (item.reps !== null && prev.reps !== null && item.reps - prev.reps === extra);
        if (cur.kind === 'pct_1rm' || cur.kind === 'kg') {
          if (p.value <= 0) break;
          const rel = round2(((cur.value - p.value) / p.value) * 100);
          if (!inRange(rel, RANGES.loadVolumePctRelative)) warn(dayIndex, item, 'load_step', { variation: rel });
        }
        if (!volumeUp) warn(dayIndex, item, 'volume_step');
        break;
      }
    }
  }
  return out;
}
