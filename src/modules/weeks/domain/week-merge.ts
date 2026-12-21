import type { NewBlock, NewDay, NewItem, TreeBlock, TreeDay, TreeItem } from './week.types.js';

// Une o corpo da rota 51 (ou 52) com a árvore gravada. Cálculo puro: quem chama grava (51) ou só valida (52).
// O cliente nunca cria nem altera marca de mudança: as marcas vêm sempre da árvore gravada (L-104).

export interface ItemIn {
  id?: string | undefined;
  exerciseId: string;
  sets: number | null;
  reps: number | null;
  perSide: boolean;
  durationSec: number | null;
  restSec?: number | null | undefined;
  distanceM: number | null;
  calories: number | null;
  loadKind: 'none' | 'pct_1rm' | 'rpe';
  loadValue: number | null;
  rpe: number | null;
  note: string | null;
  changeKeep: boolean;
}
export interface BlockIn {
  part: number;
  kind: string;
  title: string | null;
  format: string | null;
  formatParams: Record<string, number | null>;
  description: string | null;
  items: ItemIn[];
}
export interface DayIn { dayIndex: number; title: string | null; parts: number; blocks: BlockIn[] }

/** Item pronto para gravar. `key` é o id gravado (item que já existia) ou `new:N` (item novo, ainda sem id). */
export interface MergedItem extends NewItem { key: string; persisted: boolean }
export interface MergedBlock extends Omit<NewBlock, 'items'> { items: MergedItem[] }
export interface MergedDay extends Omit<NewDay, 'blocks'> { blocks: MergedBlock[] }

export interface MergeResult {
  days: MergedDay[];
  /** Itens com mudança pendente cuja carga o treinador alterou: viram `confirmed` (passo 5 da edição). */
  confirmedByEdit: number;
  /** `id` que não é item desta versão, ou que aparece duas vezes no corpo. */
  invalidItemIds: string[];
  /** Dias cujo bloco usa uma parte maior que `parts` do dia. */
  badPartDays: number[];
}

const same = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-9);

export function mergeContent(input: DayIn[], stored: TreeDay[]): MergeResult {
  const known = new Map<string, TreeItem>();
  for (const d of stored) for (const b of d.blocks) for (const i of b.items) known.set(i.id, i);
  const used = new Set<string>();
  const invalid: string[] = [];
  const badPartDays: number[] = [];
  let confirmedByEdit = 0;
  let fresh = 0;

  const mergeItem = (it: ItemIn): MergedItem => {
    let s: TreeItem | undefined;
    if (it.id !== undefined) {
      s = known.get(it.id);
      if (!s || used.has(it.id)) {
        invalid.push(it.id);
        s = undefined; // o corpo será recusado; nada daqui é gravado
      } else used.add(it.id);
    }
    let change: NewItem['change'] = null;
    if (s?.change) {
      const loadChanged = s.loadKind !== it.loadKind || !same(s.loadValue, it.loadValue);
      if (s.change.state === 'pending') {
        if (loadChanged) {
          change = { field: s.change.field, from: s.change.from, to: it.loadValue ?? s.change.to, state: 'confirmed' };
          confirmedByEdit += 1;
        } else change = s.change; // pendente nunca some por omissão: só por decisão ou por edição do valor
      } else if (it.changeKeep) change = s.change;
    }
    return {
      key: s ? s.id : `new:${(fresh += 1)}`, persisted: s !== undefined,
      exerciseId: it.exerciseId, sets: it.sets, reps: it.reps, perSide: it.perSide, durationSec: it.durationSec,
      restSec: it.restSec === undefined ? s?.restSec ?? null : it.restSec, distanceM: it.distanceM, calories: it.calories,
      loadKind: it.loadKind, loadValue: it.loadValue, rpe: it.rpe, note: it.note,
      origin: s?.origin ?? 'coach', change, retestRecommended: s?.retestRecommended ?? false,
    };
  };

  const days = input.map((d): MergedDay => ({
    dayIndex: d.dayIndex, title: d.title, parts: d.parts as 1 | 2,
    blocks: d.blocks.map((b): MergedBlock => {
      if (b.part > d.parts && !badPartDays.includes(d.dayIndex)) badPartDays.push(d.dayIndex);
      return {
        part: b.part as 1 | 2, kind: b.kind, title: b.title, format: b.format, formatParams: b.formatParams, description: b.description,
        items: b.items.map(mergeItem),
      };
    }),
  }));
  return { days, confirmedByEdit, invalidItemIds: invalid, badPartDays };
}

/** Árvore mesclada no formato lido do banco (ids = `key`), para o motor e para o `rowsPerDay`. Posições pela ordem recebida. */
export function mergedToTreeDays(days: MergedDay[]): TreeDay[] {
  return days.map((d) => {
    const perPart = new Map<number, number>();
    return {
      dayIndex: d.dayIndex, title: d.title, parts: d.parts,
      blocks: d.blocks.map((b): TreeBlock => {
        const position = perPart.get(b.part) ?? 0;
        perPart.set(b.part, position + 1);
        return {
          id: `block:${d.dayIndex}:${b.part}:${position}`, part: b.part, position, kind: b.kind, title: b.title, format: b.format, formatParams: b.formatParams,
          description: b.description,
          items: b.items.map((i, pos): TreeItem => ({
            id: i.key, position: pos, exerciseId: i.exerciseId, sets: i.sets, reps: i.reps, perSide: i.perSide, durationSec: i.durationSec, restSec: i.restSec ?? null, distanceM: i.distanceM,
            calories: i.calories, loadKind: i.loadKind, loadValue: i.loadValue, rpe: i.rpe, note: i.note, origin: i.origin, change: i.change,
            retestRecommended: i.retestRecommended,
          })),
        };
      }),
    };
  });
}
