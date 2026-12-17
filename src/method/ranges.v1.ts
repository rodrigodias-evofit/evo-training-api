export const METHOD_VERSION = 'method-v1';
export const RANGES = {
  progressPctRelative: { min: 2, max: 4 },
  progressRpeStep: { min: 0.5, max: 1 },
  peakPct: { min: 86, max: 92 },
  deloadPct: { min: 65, max: 70 },
  loadVolumePctRelative: { min: 2, max: 3 },
  loadVolumeExtra: 1,
  deloadVolumeChangePct: { min: -50, max: -40 },
  pageFullLines: 13,
  pageBlockLines: 14,
  maxDaysPerWeek: 2,                            // R06: o mesmo exercício em no máximo 2 dias distintos
  maxConsecutiveDays: 2,
  rehabMaxRpeExclusive: 9,                      // RPE 9 ou mais conta como máximo quando há lesão (decisão L-26)
  retestAfterDays: 90,
} as const;
export const PCT_TO_RPE = (pct: number): number => (pct <= 72 ? 5.5 : pct <= 82 ? 7.5 : pct <= 87 ? 8 : 9);
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
