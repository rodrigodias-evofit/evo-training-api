/**
 * Faixas de um item da semana. A edição manual (`weeks/api/content.dto.ts`) e a resposta da IA (`ai/app/accept-week-draft.ts`)
 * leem estes mesmos números: um valor que o treinador não consegue gravar também não entra pela IA.
 */
export const ITEM_LIMITS = {
  sets: { min: 1, max: 20 },
  reps: { min: 1, max: 200 },
  durationSec: { min: 1, max: 7200 },
  distanceM: { min: 1, max: 100000 },
  calories: { min: 1, max: 1000 },
  loadValue: { min: 0, max: 999 },
  pct1rm: { min: 1, max: 130 },
  rpe: { min: 1, max: 10 },
} as const;

export type ItemCountField = 'sets' | 'reps' | 'durationSec' | 'distanceM' | 'calories';
const COUNT_FIELDS: readonly ItemCountField[] = ['sets', 'reps', 'durationSec', 'distanceM', 'calories'];

const twoDecimals = (v: number): boolean => Math.round(v * 100) / 100 === v;
const halfStep = (v: number): boolean => Number.isInteger(v * 2);

/**
 * Problemas da carga, na ordem da edição manual. Cada par é [campo, mensagem]. Nulo é aceito em qualquer tipo de carga.
 * `rpe` é a coluna separada do item (a IA não a preenche).
 */
export function loadProblems(kind: string, value: number | null, rpe: number | null = null): Array<[field: 'loadValue' | 'rpe', message: string]> {
  const out: Array<['loadValue' | 'rpe', string]> = [];
  const { pct1rm, rpe: r } = ITEM_LIMITS;
  if (value !== null && !twoDecimals(value)) out.push(['loadValue', 'até 2 casas decimais']);
  if (kind === 'none' && value !== null) out.push(['loadValue', 'sem carga, o valor é nulo']);
  if (kind === 'pct_1rm' && value !== null && (value < pct1rm.min || value > pct1rm.max)) out.push(['loadValue', `percentual de ${pct1rm.min} a ${pct1rm.max}`]);
  if (kind === 'rpe' && value !== null && (value < r.min || value > r.max || !halfStep(value))) out.push(['loadValue', `RPE de ${r.min} a ${r.max}, passo de 0,5`]);
  if (rpe !== null && !halfStep(rpe)) out.push(['rpe', 'passo de 0,5']);
  return out;
}

/** Campos do item fora da faixa (contagens, faixa geral da carga e regra por tipo de carga), sem repetir campo. Vazio = dentro da faixa. */
export function itemLimitViolations(it: { [K in ItemCountField]: number | null } & { loadKind: string; loadValue: number | null }): string[] {
  const bad = new Set<string>();
  for (const f of COUNT_FIELDS) {
    const v = it[f];
    if (v !== null && (!Number.isInteger(v) || v < ITEM_LIMITS[f].min || v > ITEM_LIMITS[f].max)) bad.add(f);
  }
  const lv = it.loadValue;
  if (lv !== null && (!Number.isFinite(lv) || lv < ITEM_LIMITS.loadValue.min || lv > ITEM_LIMITS.loadValue.max)) bad.add('loadValue');
  for (const [f] of loadProblems(it.loadKind, lv)) bad.add(f);
  return [...bad];
}
