import type { BlockKind, Load, WeekItem, WeekTree } from './types.js';

export type ChangeCategory = 'up' | 'down' | 'swapped' | 'added' | 'removed' | 'same' | 'format_order';
export interface ItemChange { category: ChangeCategory; itemId: string | null; previousItemId: string | null; dayIndex: number; fromExerciseCode?: string; toExerciseCode?: string }

type Dir = 'up' | 'down' | 'same' | 'mixed';
const cmp = (a: number, b: number): Dir => (a > b ? 'up' : a < b ? 'down' : 'same');

function loadDir(a: Load, b: Load): Dir {            // a = atual, b = anterior
  if (a.kind !== b.kind) return 'mixed';
  if (a.value === null && b.value === null) return 'same';
  if (a.value === null || b.value === null) return 'mixed';
  return cmp(a.value, b.value);
}
function volDir(a: WeekItem, b: WeekItem): Dir {
  const metrics: [number | null, number | null][] = [
    [a.sets !== null && a.reps !== null ? a.sets * a.reps : null, b.sets !== null && b.reps !== null ? b.sets * b.reps : null],
    [a.durationSec, b.durationSec],
    [a.distanceM, b.distanceM],
    [a.calories, b.calories],
  ];
  for (const [x, y] of metrics) {
    if (x === null && y === null) continue;
    if (x === null || y === null) return 'mixed';
    return cmp(x, y);
  }
  return 'same';
}
const stable = (p: Record<string, string | number>): string => JSON.stringify(Object.keys(p).sort().map(k => [k, p[k]]));
const layoutChanged = (a: WeekItem, b: WeekItem): boolean =>
  (a.restSec ?? null) !== (b.restSec ?? null) || a.position !== b.position || a.blockKind !== b.blockKind || a.format !== b.format || stable(a.formatParams) !== stable(b.formatParams);

function classify(cur: WeekItem, prev: WeekItem): ChangeCategory {
  const l = loadDir(cur.load, prev.load);
  const v = volDir(cur, prev);
  const dirs = [l, v];
  if (l === 'same' && v === 'same' && !layoutChanged(cur, prev)) return 'same';
  if (dirs.includes('up') && !dirs.includes('down') && !dirs.includes('mixed')) return 'up';
  if (dirs.includes('down') && !dirs.includes('up') && !dirs.includes('mixed')) return 'down';
  return 'format_order';
}

function byDay(tree: WeekTree): Map<number, WeekItem[]> {
  const m = new Map<number, WeekItem[]>();
  for (const d of tree.days) m.set(d.dayIndex, [...(m.get(d.dayIndex) ?? []), ...d.items]);
  return m;
}
const byPosition = (items: WeekItem[]): WeekItem[] => items.map((it, i) => ({ it, i })).sort((x, y) => x.it.position - y.it.position || x.i - y.i).map(x => x.it);

export function diffWeeks(prev: WeekTree | null, cur: WeekTree): ItemChange[] {
  const out: ItemChange[] = [];
  const curDays = byDay(cur);
  const prevDays = prev ? byDay(prev) : new Map<number, WeekItem[]>();
  const dayIdxs = [...new Set([...curDays.keys(), ...prevDays.keys()])].sort((a, b) => a - b);
  for (const dayIndex of dayIdxs) {
    const curItems = curDays.get(dayIndex) ?? [];
    const prevItems = prevDays.get(dayIndex) ?? [];
    const free = new Set(prevItems);
    const unmatchedCur: WeekItem[] = [];
    for (const c of curItems) {
      const p = prevItems.find(x => free.has(x) && x.blockKind === c.blockKind && x.exercise.code === c.exercise.code);
      if (p) { free.delete(p); out.push({ category: classify(c, p), itemId: c.id, previousItemId: p.id, dayIndex }); }
      else unmatchedCur.push(c);
    }
    const unmatchedPrev = prevItems.filter(x => free.has(x));
    const blocks = new Set<BlockKind>([...unmatchedCur, ...unmatchedPrev].map(x => x.blockKind));
    for (const b of blocks) {
      const cs = byPosition(unmatchedCur.filter(x => x.blockKind === b));
      const ps = byPosition(unmatchedPrev.filter(x => x.blockKind === b));
      const n = Math.min(cs.length, ps.length);
      for (let i = 0; i < n; i++) {
        out.push({ category: 'swapped', itemId: cs[i].id, previousItemId: ps[i].id, dayIndex, fromExerciseCode: ps[i].exercise.code, toExerciseCode: cs[i].exercise.code });
      }
      for (const c of cs.slice(n)) out.push({ category: 'added', itemId: c.id, previousItemId: null, dayIndex });
      for (const p of ps.slice(n)) out.push({ category: 'removed', itemId: null, previousItemId: p.id, dayIndex });
    }
  }
  return out;
}

export function countByCategory(changes: ItemChange[]): Record<ChangeCategory, number> {
  const r: Record<ChangeCategory, number> = { up: 0, down: 0, swapped: 0, added: 0, removed: 0, same: 0, format_order: 0 };
  for (const c of changes) r[c.category] += 1;
  return r;
}
