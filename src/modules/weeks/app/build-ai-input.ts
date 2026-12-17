import type { ExerciseRef, Intent, Phase } from '../../../method/index.js';
import { buildForbidden, buildWeekRequest, type WeekAiInput } from '../../ai/index.js';
import type { TreeDay } from '../domain/week.types.js';

export interface PersonPii { name: string; email: string; birthDate: string | null }

export interface AiInputSource {
  level: 'beginner' | 'intermediate' | 'advanced';
  daysPerWeek: number;
  minutesPerSession: number;
  equipment: string[];
  intent: Intent;
  phase: Phase;
  marksOf: string[]; // ids de exercício com marca de 1RM (sem o valor)
  allowed: ExerciseRef[];
  previousDays: TreeDay[] | null;
}

type FormatParams = { minutes: number | null; rounds: number | null; step: number | null; everyMin: number | null; times: number | null };
const PARAM_KEYS = ['minutes', 'rounds', 'step', 'everyMin', 'times'] as const;

/**
 * Monta o pedido à IA copiando campo a campo. Nome, e-mail, telefone, nascimento, lesão, nota e medida nunca entram:
 * esta função nem recebe esses dados. A lesão só aparece indiretamente, no que sobrou em `allowed`.
 */
export function buildAiInput(src: AiInputSource): ReturnType<typeof buildWeekRequest> {
  const baseWeek: WeekAiInput['baseWeek'] = src.previousDays
    ? {
        days: src.previousDays.map((d) => ({
          dayIndex: d.dayIndex, focus: 'mixed' as const, parts: d.parts,
          blocks: d.blocks.map((b) => ({
            part: b.part, kind: b.kind as never, format: b.format as never,
            formatParams: Object.fromEntries(PARAM_KEYS.map((k) => [k, b.formatParams[k] ?? null])) as FormatParams,
            items: b.items.map((i) => ({
              exercise: i.exerciseId, sets: i.sets, reps: i.reps, perSide: i.perSide, durationSec: i.durationSec, distanceM: i.distanceM, calories: i.calories,
              load: { kind: i.loadKind, value: i.loadValue },
            })),
          })),
        })),
      }
    : null;
  return buildWeekRequest({
    level: src.level, daysPerWeek: src.daysPerWeek, minutesPerSession: src.minutesPerSession, equipment: src.equipment, intent: src.intent, phase: src.phase,
    oneRmFor: src.marksOf, baseWeek,
    allowed: src.allowed.map((a) => ({ id: a.code, name: a.namePt, pattern: a.pattern, kind: a.kind, equipment: a.equipment })),
  });
}

/** Nome, e-mail e nascimento do aluno e do treinador: só para a guarda que impede o vazamento. O telefone não existe no cadastro. */
export const forbiddenFor = (athlete: PersonPii, coach: PersonPii): string[] =>
  buildForbidden({ athlete: { ...athlete, phone: null }, coach: { ...coach, phone: null } });
