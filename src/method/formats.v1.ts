import type { Format } from './types.js';

export interface FormatDef { code: Format; badge: (p: Record<string, string | number>) => string; pill: ((p: Record<string, string | number>) => string) | null; cond: boolean }
export const FORMATS: Record<Format, FormatDef> = {
  amrap:          { code: 'amrap', badge: p => `AMRAP ${p.minutes}`, pill: null, cond: false },
  emom:           { code: 'emom', badge: p => `EMOM ${p.minutes}`, pill: null, cond: false },
  for_time:       { code: 'for_time', badge: () => 'For Time', pill: null, cond: false },
  ladder_21_15_9: { code: 'ladder_21_15_9', badge: () => '21-15-9 · For Time', pill: () => '21·15·9', cond: false },
  chipper:        { code: 'chipper', badge: () => 'Chipper · For Time', pill: null, cond: false },
  n_rounds:       { code: 'n_rounds', badge: p => `${p.rounds} Rounds · For Time`, pill: null, cond: false },
  death_by:       { code: 'death_by', badge: () => 'EMOM ascendente', pill: p => `+${p.step} / min`, cond: false },
  intervals:      { code: 'intervals', badge: p => `A cada ${p.everyMin} min × ${p.times}`, pill: null, cond: false },
  tabata:         { code: 'tabata', badge: () => '8 rounds · 20s/10s', pill: () => '20s', cond: false },
  engine:         { code: 'engine', badge: p => `Recuperação · ${p.minutes} min`, pill: null, cond: true },
};

const PARAM_RANGES: Partial<Record<Format, Record<string, [number, number]>>> = {
  amrap: { minutes: [1, 90] },
  emom: { minutes: [1, 90] },
  engine: { minutes: [1, 90] },
  n_rounds: { rounds: [2, 20] },
  death_by: { step: [1, 10] },
  intervals: { everyMin: [1, 15], times: [2, 20] },
};

// Falta de parâmetro lança FORMAT_PARAM_MISSING:<campo>; valor fora da faixa lança FORMAT_PARAM_INVALID:<campo>.
export function assertParams(code: Format, params: Record<string, string | number>): void {
  const required = PARAM_RANGES[code] ?? {};
  for (const [field, [min, max]] of Object.entries(required)) {
    const v = params[field];
    if (v === undefined || v === null || v === '') throw new Error(`FORMAT_PARAM_MISSING:${field}`);
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`FORMAT_PARAM_INVALID:${field}`);
  }
}

export const formatBadge = (code: Format, params: Record<string, string | number> = {}): string => { assertParams(code, params); return FORMATS[code].badge(params); };
export const formatPill = (code: Format, params: Record<string, string | number> = {}): string | null => { assertParams(code, params); return FORMATS[code].pill?.(params) ?? null; };
export const FORMAT_CODES = Object.keys(FORMATS) as Format[];
