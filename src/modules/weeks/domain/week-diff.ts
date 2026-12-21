import { countByCategory, diffWeeks, type ChangeCategory, type WeekItem, type WeekTree } from '../../../method/index.js';

// Cálculo puro da diferença entre duas semanas e do texto de resumo. Usado pela rota 53 e pela aprovação (HIST-ET-015).
// Quem classifica cada item é `diffWeeks` do motor; aqui só se juntam nomes e valores.

export type Counts = Record<ChangeCategory, number>;
export interface DiffValues { loadKind: string; loadValue: number | null; sets: number | null; reps: number | null; durationSec: number | null; restSec?: number | null | undefined; distanceM: number | null; calories: number | null }
export interface DiffItem {
  itemId: string | null;
  dayIndex: number;
  blockKind: string;
  exerciseName: string;
  previousExerciseName: string | null;
  category: ChangeCategory;
  before: DiffValues | null;
  after: DiffValues | null;
}

const valuesOf = (i: WeekItem): DiffValues => ({
  loadKind: i.load.kind, loadValue: i.load.value, sets: i.sets, reps: i.reps, durationSec: i.durationSec, restSec: i.restSec ?? null, distanceM: i.distanceM, calories: i.calories,
});
const indexById = (t: WeekTree | null): Map<string, WeekItem> => new Map((t?.days ?? []).flatMap((d) => d.items.map((i): [string, WeekItem] => [i.id, i])));

/** Itens na ordem do motor (dia, depois a ordem de `diffWeeks`). Sem base, todos são `added`. */
export function buildDiff(previous: WeekTree | null, current: WeekTree): { counts: Counts; items: DiffItem[] } {
  const changes = diffWeeks(previous, current);
  const cur = indexById(current);
  const prev = indexById(previous);
  const items = changes.map((c): DiffItem => {
    const now = c.itemId === null ? undefined : cur.get(c.itemId);
    const before = c.previousItemId === null ? undefined : prev.get(c.previousItemId);
    const ref = now ?? before;
    return {
      itemId: now ? now.id : null,
      dayIndex: c.dayIndex,
      blockKind: ref?.blockKind ?? 'core',
      exerciseName: ref?.exercise.namePt ?? '',
      previousExerciseName: c.category === 'swapped' ? (before?.exercise.namePt ?? null) : null,
      category: c.category,
      before: before ? valuesOf(before) : null,
      after: now ? valuesOf(now) : null,
    };
  });
  return { counts: countByCategory(changes), items };
}

const DAY_LABEL: Record<number, string> = { 1: 'Dia 1', 2: 'Dia 2', 3: 'Dia 3', 4: 'Dia 4', 5: 'Dia 5', 6: 'Dia 6', 7: 'Dia 7' };
const CAT_LABEL = { up: 'subiu', down: 'desceu', swapped: 'trocado', added: 'adicionado', removed: 'removido' } as const;
const WEIGHT = { up: 0, down: 1, swapped: 2, added: 3, removed: 4 } as const;
export const SUMMARY_MAX = 2000;

/** Uma linha de contagens e até 5 destaques (subiu, desceu, trocado, adicionado, removido; depois dia e nome). Texto do sistema: a IA não o escreve. */
export function summaryText(counts: Counts, items: DiffItem[]): string {
  const head = `Subiu: ${counts.up} · Desceu: ${counts.down} · Trocado: ${counts.swapped} · Adicionado: ${counts.added} · Removido: ${counts.removed}`;
  const hl = items
    .filter((i): i is DiffItem & { category: keyof typeof WEIGHT } => i.category in WEIGHT)
    .sort((a, b) => WEIGHT[a.category] - WEIGHT[b.category] || a.dayIndex - b.dayIndex || a.exerciseName.localeCompare(b.exerciseName, 'pt-BR'))
    .slice(0, 5)
    .map((i) => `${DAY_LABEL[i.dayIndex] ?? `Dia ${i.dayIndex}`}: ${i.exerciseName} (${CAT_LABEL[i.category]})`);
  return (hl.length ? `${head}\n${hl.join('\n')}` : head).slice(0, SUMMARY_MAX);
}
