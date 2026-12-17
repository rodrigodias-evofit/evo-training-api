export const LB_TO_KG_TABLE: Record<number, number> = { 225: 100, 155: 70, 135: 60, 95: 42.5, 50: 22.5 };
export function lbToKg(lb: number): number {
  if (!(lb > 0)) throw new Error('LB_INVALID');
  if (LB_TO_KG_TABLE[lb] !== undefined) return LB_TO_KG_TABLE[lb];
  return Math.round((lb * 0.45359237) / 2.5) * 2.5;
}
export const RUN_EQUIVALENTS: Record<number, { bikeCal: [number, number]; rowM: number | null; doubleUnders: number | null }> = {
  400:  { bikeCal: [20, 15], rowM: 500, doubleUnders: 50 },
  800:  { bikeCal: [40, 30], rowM: null, doubleUnders: 100 },
  1000: { bikeCal: [50, 40], rowM: null, doubleUnders: null },
};
export const duToSu = (du: number, factor: 2 | 1.5 = 2): number => Math.round(du * factor);
export const SHUTTLE_FALLBACK = ['shuttle_run', 'double_under', 'single_under'] as const;
export const RPE_PCT_TABLE = [{ pct: 70, rpe: [5, 6] }, { pct: 80, rpe: [7, 8] }, { pct: 85, rpe: [8, 8] }, { pct: 90, rpe: [9, 9] }] as const;
