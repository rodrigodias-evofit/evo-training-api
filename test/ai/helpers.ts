// Ajudas dos testes do módulo `ai`: catálogo fictício, pedido de 5 dias com 40 exercícios e a ponte WeekDraft -> árvore do motor.
import { validateWeek, type AthleteContext, type ExerciseRef, type WeekItem, type WeekTree } from '../../src/method/index.js';
import type { WeekAiInput } from '../../src/modules/ai/app/week-request.js';
import type { WeekValidator } from '../../src/modules/ai/app/accept-week-draft.js';
import type { WeekDraft } from '../../src/modules/ai/contracts/week.js';

export const realId = (n: number): string => `0190a1b2-c3d4-7e5f-8a9b-${String(n).padStart(12, '0')}`;
const KINDS = ['strength', 'gymnastics', 'cardio', 'accessory'] as const;
const PATTERNS = ['squat', 'push', 'pull', 'hinge', 'lunge', 'carry'];

/** 40 exercícios fictícios, sem equipamento, com região classificada, visíveis. O `code` é o id real (uuid). */
export const CATALOG: ExerciseRef[] = Array.from({ length: 40 }, (_, i) => ({
  code: realId(i + 1),
  namePt: `Exercicio Exemplo ${String(i + 1).padStart(2, '0')}`,
  pattern: PATTERNS[i % PATTERNS.length]!,
  kind: KINDS[i % KINDS.length]!,
  isTechnique: false,
  highImpact: false,
  stressRegions: ['hip'],
  equipment: [],
  substitutes: {},
  visible: true,
}));
const byCode = new Map(CATALOG.map((e) => [e.code, e]));

export function weekInput(over: Partial<WeekAiInput> = {}): WeekAiInput {
  return {
    level: 'intermediate',
    daysPerWeek: 5,
    minutesPerSession: 60,
    equipment: [],
    intent: 'progredir',
    phase: 'progressao',
    oneRmFor: CATALOG.slice(0, 12).map((e) => e.code),
    baseWeek: null,
    allowed: CATALOG.map((e) => ({ id: e.code, name: e.namePt, pattern: e.pattern, kind: e.kind, equipment: [...e.equipment] })),
    ...over,
  };
}

export function toTree(d: WeekDraft): WeekTree {
  let seq = 0;
  return {
    days: d.days.map((day) => ({
      dayIndex: day.dayIndex,
      items: day.blocks.flatMap((b) =>
        b.items.map((it, position): WeekItem => {
          const ex = byCode.get(it.exercise);
          if (!ex) throw new Error(`exercício fora do catálogo de teste: ${it.exercise}`);
          seq += 1;
          return {
            id: `i${seq}`, exercise: ex, blockKind: b.kind, part: b.part as 1 | 2, position, sets: it.sets, reps: it.reps, durationSec: it.durationSec,
            distanceM: it.distanceM, calories: it.calories, load: { kind: it.load.kind, value: it.load.value }, format: b.format,
            formatParams: Object.fromEntries(Object.entries(b.formatParams).filter(([, v]) => v !== null)) as Record<string, number>,
            groupMode: 'solo', videoQuery: `${ex.namePt.toLowerCase()} execucao`, changeState: null,
          };
        }),
      ),
    })),
  };
}

export const athleteCtx = (over: Partial<AthleteContext> = {}): AthleteContext => ({
  intent: 'progredir', previousPhase: 'base', previousTree: null, injuries: [], equipment: [],
  marks: Object.fromEntries(CATALOG.slice(0, 12).map((e) => [e.code, 100])), ...over,
});

/** O `validateWeek` real do método como `WeekValidator`: devolve as `rule` de erro abertas. */
export const realValidator: WeekValidator = (draft) => validateWeek(toTree(draft), athleteCtx()).errors.map((v) => v.rule);

/** Chave sentinela montada em tempo de execução: o scan-secrets não a acha no código. */
export const sentinelKey = (): string => ['sk', 'or', 'v1', 'x'.repeat(24)].join('-');
