import { describe, expect, it } from 'vitest';
import { countByCategory, diffWeeks } from './diff.js';
import type { BlockKind, WeekItem, WeekTree } from './types.js';

// Gerador com semente fixa (sem relógio e sem acaso do ambiente).
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
const CODES = ['a', 'b', 'c', 'd', 'e'];
const BLOCKS: BlockKind[] = ['strength', 'metcon', 'accessory'];

function randomTree(r: () => number, prefix: string): WeekTree {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const days: WeekTree['days'] = [];
  let n = 0;
  for (let d = 1; d <= 7; d++) {
    if (r() < 0.5) continue;
    const count = Math.floor(r() * 6);
    const items: WeekItem[] = [];
    for (let i = 0; i < count; i++) {
      n += 1;
      items.push({
        id: `${prefix}${n}`,
        exercise: { code: pick(CODES), namePt: 'x', pattern: 'p', kind: 'strength', isTechnique: false, highImpact: false, stressRegions: ['hip'], equipment: [], substitutes: {}, visible: true },
        blockKind: pick(BLOCKS), part: 1, position: Math.floor(r() * 4),
        sets: pick([3, 4, 5, null]), reps: pick([5, 8, null]), durationSec: pick([null, 60]), distanceM: null, calories: null,
        load: pick([{ kind: 'pct_1rm' as const, value: 80 }, { kind: 'pct_1rm' as const, value: 85 }, { kind: 'rpe' as const, value: 7 }, { kind: 'none' as const, value: null }]),
        format: null, formatParams: {}, groupMode: 'solo', videoQuery: null, changeState: null,
      });
    }
    days.push({ dayIndex: d, items });
  }
  return { days };
}

const key = (i: WeekItem): string => `${i.blockKind}|${i.exercise.code}`;
// Oráculo por contagem: por (dia, bloco, código) casa min(atual, anterior); o resto do bloco forma pares de troca.
function oracle(prev: WeekTree, cur: WeekTree): { removed: number; swapped: number; added: number } {
  const group = (t: WeekTree): Map<number, WeekItem[]> => {
    const m = new Map<number, WeekItem[]>();
    for (const d of t.days) m.set(d.dayIndex, [...(m.get(d.dayIndex) ?? []), ...d.items]);
    return m;
  };
  const pg = group(prev); const cg = group(cur);
  let removed = 0; let swapped = 0; let added = 0;
  for (const dayIndex of new Set([...pg.keys(), ...cg.keys()])) {
    const pi = pg.get(dayIndex) ?? []; const ci = cg.get(dayIndex) ?? [];
    const keys = new Set([...pi, ...ci].map(key));
    const leftP: Record<string, number> = {}; const leftC: Record<string, number> = {};
    for (const k of keys) {
      const p = pi.filter(x => key(x) === k).length; const c = ci.filter(x => key(x) === k).length;
      const m = Math.min(p, c);
      const block = k.split('|')[0];
      leftP[block] = (leftP[block] ?? 0) + p - m;
      leftC[block] = (leftC[block] ?? 0) + c - m;
    }
    for (const b of new Set([...Object.keys(leftP), ...Object.keys(leftC)])) {
      const p = leftP[b] ?? 0; const c = leftC[b] ?? 0;
      const pairs = Math.min(p, c);
      swapped += pairs; removed += p - pairs; added += c - pairs;
    }
  }
  return { removed, swapped, added };
}

describe('propriedades do diff (semente fixa, 500 pares)', () => {
  it('a soma das seis categorias do item atual é igual ao número de itens atuais; removed e swapped batem com o oráculo', () => {
    const r = rng(20270101);
    for (let n = 0; n < 500; n++) {
      const prev = randomTree(r, 'p'); const cur = randomTree(r, 'c');
      const total = cur.days.reduce((a, d) => a + d.items.length, 0);
      const counts = countByCategory(diffWeeks(prev, cur));
      const six = counts.up + counts.down + counts.swapped + counts.added + counts.same + counts.format_order;
      expect(six, `par ${n}`).toBe(total);
      const o = oracle(prev, cur);
      expect(counts.removed, `par ${n} removed`).toBe(o.removed);
      expect(counts.swapped, `par ${n} swapped`).toBe(o.swapped);
      expect(counts.added, `par ${n} added`).toBe(o.added);
    }
  });
  it('diffWeeks(w, w) só tem same', () => {
    const r = rng(7);
    for (let n = 0; n < 500; n++) {
      const w = randomTree(r, 'w');
      expect(diffWeeks(w, w).every(c => c.category === 'same'), `semana ${n}`).toBe(true);
    }
  });
  it('sem semana anterior, tudo é added', () => {
    const r = rng(11);
    for (let n = 0; n < 100; n++) {
      const w = randomTree(r, 'w');
      expect(diffWeeks(null, w).every(c => c.category === 'added')).toBe(true);
    }
  });
});
