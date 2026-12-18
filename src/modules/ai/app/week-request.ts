import { exerciseNameForAi } from '../../../platform/text/index.js';
import { ExerciseAliases } from '../contracts/exercise-aliases.js';
import type { AllowedExercise, Intent, Phase, WeekAiRequest, WeekDraft } from '../contracts/week.js';
import type { BaseItem } from './accept-week-draft.js';

/** Item da semana de referência como o chamador a tem: id real do exercício e, talvez, carga em quilos. */
export interface BaseItemInput {
  exercise: string; // id real
  sets: number | null;
  reps: number | null;
  perSide: boolean;
  durationSec: number | null;
  distanceM: number | null;
  calories: number | null;
  load: { kind: 'none' | 'pct_1rm' | 'rpe' | 'kg'; value: number | null };
}
export interface BaseBlockInput {
  part: number;
  kind: WeekDraft['days'][number]['blocks'][number]['kind'];
  format: WeekDraft['days'][number]['blocks'][number]['format'];
  formatParams: { minutes: number | null; rounds: number | null; step: number | null; everyMin: number | null; times: number | null };
  items: BaseItemInput[];
}
export interface BaseDayInput {
  dayIndex: number;
  focus: WeekDraft['days'][number]['focus'];
  parts: number;
  blocks: BaseBlockInput[];
}
export interface WeekAiInput {
  level: WeekAiRequest['level'];
  daysPerWeek: number;
  minutesPerSession: number;
  equipment: string[];
  intent: Intent;
  phase: Phase;
  oneRmFor: string[]; // ids reais
  baseWeek: { days: BaseDayInput[] } | null; // ids reais
  allowed: Array<{ id: string /* real */; name: string; pattern: string; kind: AllowedExercise['kind']; equipment: string[] }>;
}

/**
 * Monta o pedido à IA copiando campo a campo (nunca `{...input}`): campo a mais do chamador (nome, e-mail, nascimento, lesão) não passa.
 * Troca todo id real por id curto (L-39). Item da semana base que não está na lista permitida (arquivado, de região lesionada, sem equipamento)
 * sai do pedido: a IA não pode usá-lo, e o aceite compara só o que a IA viu.
 */
export function buildWeekRequest(input: WeekAiInput): { request: WeekAiRequest; aliases: ExerciseAliases } {
  const aliases = ExerciseAliases.from(input.allowed.map((a) => a.id));
  const allowed: AllowedExercise[] = input.allowed
    .filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i)
    .map((a) => {
      const id = aliases.toShort(a.id)!;
      // O nome é dado, nunca instrução: só os caracteres de EXERCISE_NAME_RE seguem (vale também para nome gravado antes da regra).
      return { id, name: exerciseNameForAi(a.name, `exercicio ${id}`), pattern: a.pattern, kind: a.kind, equipment: [...a.equipment] };
    });
  const oneRmFor = [...new Set(input.oneRmFor.map((id) => aliases.toShort(id)).filter((s): s is string => s !== null))];
  const baseWeek: WeekDraft | null = input.baseWeek
    ? {
        schemaVersion: 1,
        days: input.baseWeek.days.map((d) => ({
          dayIndex: d.dayIndex,
          focus: d.focus,
          parts: d.parts,
          blocks: d.blocks.map((b) => ({
            part: b.part,
            kind: b.kind,
            format: b.format,
            formatParams: { minutes: b.formatParams.minutes, rounds: b.formatParams.rounds, step: b.formatParams.step, everyMin: b.formatParams.everyMin, times: b.formatParams.times },
            items: b.items.flatMap((it) => {
              const short = aliases.toShort(it.exercise);
              if (short === null) return [];
              const inKg = it.load.kind === 'kg'; // carga em quilos nunca chega à IA
              return [
                {
                  exercise: short,
                  sets: it.sets,
                  reps: it.reps,
                  perSide: it.perSide,
                  durationSec: it.durationSec,
                  distanceM: it.distanceM,
                  calories: it.calories,
                  load: inKg ? { kind: 'none' as const, value: null } : { kind: it.load.kind as 'none' | 'pct_1rm' | 'rpe', value: it.load.value },
                  change: null,
                },
              ];
            }),
          })),
        })),
      }
    : null;
  const request: WeekAiRequest = {
    schemaVersion: 1,
    level: input.level,
    daysPerWeek: input.daysPerWeek,
    minutesPerSession: input.minutesPerSession,
    equipment: [...input.equipment],
    intent: input.intent,
    phase: input.phase,
    oneRmFor,
    baseWeek,
    allowed,
  };
  return { request, aliases };
}

/** Itens da semana base, no formato que o aceite compara (ids curtos). */
export function baseItemsOf(request: WeekAiRequest): BaseItem[] {
  return (request.baseWeek?.days ?? []).flatMap((d) =>
    d.blocks.flatMap((b) => b.items.map((it) => ({ dayIndex: d.dayIndex, blockKind: b.kind, exercise: it.exercise, loadKind: it.load.kind, loadValue: it.load.value }))),
  );
}
