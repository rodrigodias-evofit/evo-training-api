import type { BlockKind, ExerciseRef, Format, WeekItem, WeekTree } from '../../../method/index.js';
import type { WeekDraft } from '../../ai/index.js';
import type { NewDay, NewItem } from '../domain/week.types.js';

type DraftBlock = WeekDraft['days'][number]['blocks'][number];

/** Só os parâmetros que existem; o vocabulário é o do motor (`minutes`, `rounds`, `step`, `everyMin`, `times`). */
const paramsOf = (b: DraftBlock): Record<string, number> =>
  Object.fromEntries(Object.entries(b.formatParams).filter((e): e is [string, number] => e[1] !== null));

/** Rascunho da IA (ids reais) para a árvore que o motor valida. Mesmo vocabulário: nada a traduzir. */
export function draftToMethodTree(d: WeekDraft, refs: ReadonlyMap<string, ExerciseRef>, videoQueries: ReadonlyMap<string, string>): WeekTree {
  let seq = 0;
  return {
    days: d.days.map((day) => ({
      dayIndex: day.dayIndex,
      items: day.blocks.flatMap((b) =>
        b.items.map((it, position): WeekItem => {
          const ex = refs.get(it.exercise);
          if (!ex) throw new Error('DRAFT_EXERCISE_UNKNOWN');
          seq += 1;
          return {
            id: `draft-${seq}`, exercise: ex, blockKind: b.kind as BlockKind, part: b.part as 1 | 2, position, sets: it.sets, reps: it.reps,
            durationSec: it.durationSec, distanceM: it.distanceM, calories: it.calories, load: { kind: it.load.kind, value: it.load.value },
            format: b.format as Format | null, formatParams: paramsOf(b), groupMode: 'solo', videoQuery: videoQueries.get(it.exercise) ?? null,
            changeState: null, // a marca da IA espera a decisão do treinador; só a regra R12 da aprovação a cobra
          };
        }),
      ),
    })),
  };
}

/**
 * Rascunho aceito (ids reais) para a árvore a gravar. Item com `change` vira marca `pending` (o treinador decide depois).
 * `retest` diz se o exercício pede novo teste de 1RM: a decisão é de `isRetestDue` do motor, calculada por quem chama.
 */
export function draftToNewDays(d: WeekDraft, retest: (exerciseId: string) => boolean): NewDay[] {
  return d.days.map((day) => {
    const maxPart = day.blocks.reduce((m, b) => Math.max(m, b.part), 1);
    return {
      dayIndex: day.dayIndex, title: null, parts: (maxPart >= 2 ? 2 : 1) as 1 | 2,
      blocks: day.blocks.map((b) => ({
        part: b.part as 1 | 2, kind: b.kind, title: null, format: b.format, formatParams: paramsOf(b), description: null,
        items: b.items.map((it): NewItem => ({
          exerciseId: it.exercise, sets: it.sets, reps: it.reps, perSide: it.perSide, durationSec: it.durationSec, distanceM: it.distanceM, calories: it.calories,
          loadKind: it.load.kind, loadValue: it.load.value, rpe: null, note: null, origin: 'ai',
          change: it.change ? { field: it.change.field, from: it.change.from, to: it.change.to, state: 'pending' } : null,
          retestRecommended: retest(it.exercise),
        })),
      })),
    };
  });
}
