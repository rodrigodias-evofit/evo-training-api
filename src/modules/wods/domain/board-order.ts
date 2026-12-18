import type { ResultKind, Scale } from './wod.types.js';

export interface OrderableRow {
  scale: Scale;
  resultKind: ResultKind;
  timeMs: number | null;
  rounds: number | null;
  extraReps: number | null;
  loadKg: number | null;
  performedAt: Date;
}

export const SCALE_ORDER: readonly Scale[] = ['rx', 'scaled'];
export const KIND_ORDER: readonly ResultKind[] = ['time', 'rounds_reps', 'load'];

const at = (r: OrderableRow): number => r.performedAt.getTime();
/**
 * Tempo: menor primeiro. Rounds e repetições: mais rounds primeiro, depois mais repetições. Carga: maior primeiro.
 * Empate: quem registrou antes (`performedAt` menor) fica na frente.
 */
export const compare: Record<ResultKind, (a: OrderableRow, b: OrderableRow) => number> = {
  time: (a, b) => (a.timeMs ?? 0) - (b.timeMs ?? 0) || at(a) - at(b),
  rounds_reps: (a, b) => (b.rounds ?? 0) - (a.rounds ?? 0) || (b.extraReps ?? 0) - (a.extraReps ?? 0) || at(a) - at(b),
  load: (a, b) => (b.loadKg ?? 0) - (a.loadKg ?? 0) || at(a) - at(b),
};

/** Separa em grupos (Rx antes de escalado; em cada escala, tempo, rounds e carga), ordena cada grupo e não devolve grupo vazio. */
export function groupRows<T extends OrderableRow>(rows: readonly T[]): Array<{ scale: Scale; resultKind: ResultKind; rows: T[] }> {
  const out: Array<{ scale: Scale; resultKind: ResultKind; rows: T[] }> = [];
  for (const scale of SCALE_ORDER) {
    for (const resultKind of KIND_ORDER) {
      const part = rows.filter((r) => r.scale === scale && r.resultKind === resultKind).sort(compare[resultKind]);
      if (part.length > 0) out.push({ scale, resultKind, rows: part });
    }
  }
  return out;
}
