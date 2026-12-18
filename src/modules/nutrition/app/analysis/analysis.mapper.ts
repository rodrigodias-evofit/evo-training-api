import type { AnalysisRow, AnalysisStatus } from '../../infra/analysis.repository.js';

/** `analysis` do MealDto (HIST-ET-024). Só o próprio aluno o recebe; para o treinador o campo é sempre nulo. */
export interface MealAnalysisDto {
  id: string;
  status: AnalysisStatus;
  foods: Array<{ name: string; portion: string; kcal: number }> | null;
  kcalEst: number | null;
  proteinEst: number | null;
  carbsEst: number | null;
  fatEst: number | null;
  marginPct: number | null;
  disclaimerCode: 'ESTIMATE_CHECK_BEFORE_SAVE' | null;
  failureCode: string | null;
}

const num = (v: string | null): number | null => (v === null ? null : Number(v));
const foodsOf = (v: unknown): MealAnalysisDto['foods'] => (Array.isArray(v) ? (v as MealAnalysisDto['foods']) : null);

export const toAnalysisDto = (r: AnalysisRow): MealAnalysisDto => ({
  id: r.id,
  status: r.status,
  foods: foodsOf(r.foods),
  kcalEst: r.kcal_est,
  proteinEst: num(r.protein_est),
  carbsEst: num(r.carbs_est),
  fatEst: num(r.fat_est),
  marginPct: r.margin_pct,
  disclaimerCode: r.disclaimer_code === 'ESTIMATE_CHECK_BEFORE_SAVE' ? 'ESTIMATE_CHECK_BEFORE_SAVE' : null,
  failureCode: r.failure_code,
});
