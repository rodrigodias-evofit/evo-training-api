import { HARD_RULES, WARNING_RULES } from './rules/index.js';
import type { AthleteContext, ValidationResult, Violation, WeekTree } from './types.js';

const order = (a: Violation, b: Violation): number => {
  if (a.rule !== b.rule) return a.rule < b.rule ? -1 : 1;
  const da = a.dayIndex ?? -1;
  const db = b.dayIndex ?? -1;
  if (da !== db) return da - db;
  const ia = a.itemId ?? '';
  const ib = b.itemId ?? '';
  return ia === ib ? 0 : ia < ib ? -1 : 1;
};

// Roda as 12 regras duras e os 5 avisos. Não altera a árvore nem o contexto. A saída é recalculada a cada chamada.
export function validateWeek(tree: WeekTree, ctx: AthleteContext, opts?: { allowArchived?: boolean }): ValidationResult {
  const errors = HARD_RULES.flatMap(r => r(tree, ctx, opts)).sort(order);
  const warnings = WARNING_RULES.flatMap(r => r(tree, ctx, opts)).sort(order);
  return { errors, warnings };
}
