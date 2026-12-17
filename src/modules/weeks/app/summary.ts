import { countByCategory, diffWeeks, type ChangeCategory, type WeekItem, type WeekTree } from '../../../method/index.js';

export type Counts = Record<ChangeCategory, number>;
export interface DiffSide { loadKind: string; loadValue: number | null; sets: number | null; reps: number | null }
export interface DiffItem {
  itemId: string | null; dayIndex: number; blockKind: string; exerciseName: string; category: ChangeCategory; before: DiffSide | null; after: DiffSide | null;
}

const DAY_LABEL: Record<number, string> = { 1: 'Dia 1', 2: 'Dia 2', 3: 'Dia 3', 4: 'Dia 4', 5: 'Dia 5', 6: 'Dia 6', 7: 'Dia 7' };
const CAT_LABEL = { up: 'subiu', down: 'desceu', swapped: 'trocado', added: 'adicionado', removed: 'removido' } as const;
const WEIGHT = { up: 0, down: 1, swapped: 2, added: 3, removed: 4 } as const;
/** Limite da coluna `week_versions.change_summary`. */
export const SUMMARY_MAX = 2000;

const side = (i: WeekItem): DiffSide => ({ loadKind: i.load.kind, loadValue: i.load.value, sets: i.sets, reps: i.reps });
const itemsOf = (t: WeekTree | null): Map<string, WeekItem> => new Map((t?.days ?? []).flatMap((d) => d.items).map((i) => [i.id, i]));

/** Texto do resumo: cabeçalho com as cinco contagens e até 5 destaques, em ordem fixa. O texto é do sistema; a IA não o escreve. */
export function buildSummary(counts: Counts, items: DiffItem[]): string {
  const head = `Subiu: ${counts.up} · Desceu: ${counts.down} · Trocado: ${counts.swapped} · Adicionado: ${counts.added} · Removido: ${counts.removed}`;
  const hl = items
    .filter((i) => i.category in WEIGHT)
    .sort((a, b) => WEIGHT[a.category as keyof typeof WEIGHT] - WEIGHT[b.category as keyof typeof WEIGHT] || a.dayIndex - b.dayIndex || a.exerciseName.localeCompare(b.exerciseName, 'pt-BR'))
    .slice(0, 5)
    .map((i) => `${DAY_LABEL[i.dayIndex] ?? `Dia ${i.dayIndex}`}: ${i.exerciseName} (${CAT_LABEL[i.category as keyof typeof CAT_LABEL]})`);
  return hl.length ? `${head}\n${hl.join('\n')}` : head;
}

/** Diferença entre a semana base (ou nada) e a atual, com contagens, itens e texto (limitado a 2000 caracteres). Sem base, tudo é `added`. */
export function buildChangeSummary(previous: WeekTree | null, current: WeekTree): { counts: Counts; summaryText: string; items: DiffItem[] } {
  const changes = diffWeeks(previous, current);
  const counts = countByCategory(changes);
  const cur = itemsOf(current);
  const prev = itemsOf(previous);
  const items = changes.map((c): DiffItem => {
    const after = c.itemId ? cur.get(c.itemId) : undefined;
    const before = c.previousItemId ? prev.get(c.previousItemId) : undefined;
    const shown = after ?? before;
    return {
      itemId: c.itemId, dayIndex: c.dayIndex, blockKind: shown?.blockKind ?? '', exerciseName: shown?.exercise.namePt ?? '', category: c.category,
      before: before ? side(before) : null, after: after ? side(after) : null,
    };
  });
  return { counts, summaryText: buildSummary(counts, items).slice(0, SUMMARY_MAX), items };
}
