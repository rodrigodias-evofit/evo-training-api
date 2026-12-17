import type { AthleteContext, ExerciseRef, Region, WeekDay, WeekItem, WeekTree } from '../types.js';

let seq = 0;
export const resetIds = (): void => { seq = 0; };

export function ref(code: string, pattern: string, regions: Region[], overrides: Partial<ExerciseRef> = {}): ExerciseRef {
  return {
    code, namePt: code, pattern, kind: 'strength', isTechnique: false, highImpact: false,
    stressRegions: regions, equipment: [], substitutes: {}, visible: true, ...overrides,
  };
}

export function item(overrides: Partial<Omit<WeekItem, 'exercise'>> & { exercise?: Partial<ExerciseRef> } = {}): WeekItem {
  seq += 1;
  const { exercise, ...rest } = overrides;
  return {
    id: `i${seq}`,
    exercise: ref('squat_back', 'squat', ['knee', 'hip', 'lower_back'], { equipment: ['barbell'], ...exercise }),
    blockKind: 'strength', part: 1, position: 0, sets: 4, reps: 8, durationSec: null, distanceM: null, calories: null,
    load: { kind: 'pct_1rm', value: 80 }, format: null, formatParams: {}, groupMode: 'solo',
    videoQuery: 'back squat agachamento costas execucao', changeState: null,
    ...rest,
  };
}

export const day = (dayIndex: number, items: WeekItem[]): WeekDay => ({ dayIndex, items });
export const week = (days: WeekDay[]): WeekTree => ({ days });

export function ctx(overrides: Partial<AthleteContext> = {}): AthleteContext {
  return {
    intent: 'progredir', previousPhase: 'base', previousTree: null, injuries: [],
    equipment: ['barbell', 'rack'], marks: { squat_back: 100 }, ...overrides,
  };
}

// Itens prontos para readaptação e catálogo de exemplo (classificação provisória, igual à do catálogo).
export const EX = {
  air_squat: ref('air_squat', 'squat', ['knee', 'hip', 'lower_back', 'ankle_foot'], { kind: 'gymnastics' }),
  push_up: ref('push_up', 'push', ['shoulder', 'elbow_wrist'], { kind: 'gymnastics' }),
  thruster: ref('thruster', 'squat', ['shoulder', 'knee', 'hip', 'lower_back'], { equipment: ['barbell'] }),
  power_snatch: ref('power_snatch', 'olympic', ['shoulder', 'hip', 'lower_back', 'knee'], { equipment: ['barbell'], highImpact: true }),
  squat_snatch: ref('squat_snatch', 'olympic', ['shoulder', 'hip', 'knee', 'lower_back'], { equipment: ['barbell'], highImpact: true }),
  wall_ball: ref('wall_ball', 'squat', ['shoulder', 'knee', 'hip'], { equipment: ['wall_ball'] }),
  burpee: ref('burpee', 'conditioning', ['shoulder', 'knee', 'hip', 'lower_back'], { kind: 'cardio', highImpact: true }),
  ring_dip: ref('ring_dip', 'push', ['shoulder', 'elbow_wrist'], { kind: 'gymnastics', equipment: ['rings'] }),
  handstand_hold: ref('handstand_hold', 'push', ['shoulder', 'elbow_wrist', 'neck'], { kind: 'gymnastics' }),
  handstand_push_up: ref('handstand_push_up', 'push', ['shoulder', 'elbow_wrist', 'neck'], { kind: 'gymnastics' }),
  box_jump: ref('box_jump', 'jump', ['knee', 'ankle_foot', 'hip'], { kind: 'cardio', highImpact: true, equipment: ['box'] }),
  run_outdoor: ref('run_outdoor', 'run', ['knee', 'ankle_foot', 'hip'], { kind: 'cardio', highImpact: true }),
  back_squat: ref('back_squat', 'squat', ['knee', 'hip', 'lower_back'], { equipment: ['barbell'] }),
  walking_lunge: ref('walking_lunge', 'lunge', ['knee', 'hip', 'ankle_foot'], { kind: 'gymnastics' }),
  deadlift: ref('deadlift', 'hinge', ['lower_back', 'knee'], { equipment: ['barbell'] }),
  pvc_snatch_drill: ref('pvc_snatch_drill', 'olympic', ['shoulder', 'hip'], { isTechnique: true, equipment: ['pvc'] }),
  mobility_flow: ref('mobility_flow', 'mobility', ['hip', 'lower_back'], { kind: 'accessory' }),
  sprint: ref('sprint', 'run', ['knee', 'ankle_foot', 'hip'], { kind: 'cardio', highImpact: true }),
  double_under: ref('double_under', 'jump', ['ankle_foot', 'knee'], { kind: 'cardio', highImpact: true }),
  power_clean: ref('power_clean', 'olympic', ['hip', 'lower_back', 'knee', 'shoulder'], { equipment: ['barbell'], highImpact: true }),
  unclassified: ref('unclassified', 'misc', []),
} as const;
