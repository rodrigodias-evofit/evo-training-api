import type { WeekTree } from '../../../method/index.js';
import { buildDiff, summaryText, type Counts, type DiffItem } from '../domain/week-diff.js';

export type { Counts, DiffItem } from '../domain/week-diff.js';

/**
 * Resumo de mudanças da semana: único ponto que monta `counts`, `items` e `summaryText`.
 * A rota 53 devolve o resultado como está; a aprovação (HIST-ET-015) grava `summaryText` em `change_summary`.
 * `previous = null` (sem semana base): todos os itens saem como `added`. A classificação é a de `diffWeeks` do motor.
 */
export function buildChangeSummary(previous: WeekTree | null, current: WeekTree): { counts: Counts; summaryText: string; items: DiffItem[] } {
  const { counts, items } = buildDiff(previous, current);
  return { counts, summaryText: summaryText(counts, items), items };
}
